"""Terminus: a small world after Asimov's Foundation. Run it and open the page it prints.

Mayor Hardin and the envoy Rodric are Claude agents who want opposite things. Both can move,
speak and make a treaty; only Rodric can signal the war fleet. Pirenne and Mallow walk by plain code; when spoken to, d3 picks
their answer if it is sure, and otherwise Claude writes one. The fleet is plain code.
The local model d3 plays Seldon's Plan: it predicts each agent's next action, and is sometimes wrong.
You are the Mule, a stranger who whispers and tampers with the power. Surprise the Plan often enough
and Seldon's recording in the Vault is wrong. At the end, Claude writes the history of the run.
The page is game.html: scene.js draws the town in 3D, sound.js makes the sound, game.js replays each turn.
"""
import asyncio
import json
import signal
import threading
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import ollama
from claude_agent_sdk import (AssistantMessage, ClaudeAgentOptions, ResultMessage, TextBlock,
                              create_sdk_mcp_server, query, tool)

HERE = Path(__file__).parent
PORT = 8010
PAGES = {"/": ("game.html", "text/html"), "/scene.js": ("scene.js", "text/javascript"),
         "/sound.js": ("sound.js", "text/javascript"), "/game.js": ("game.js", "text/javascript")}
MODEL = "claude-haiku-5-5"
ASSETS = {f"/{path.relative_to(HERE).as_posix()}": path for path in (HERE / "assets").rglob("*") if path.is_file()}
KINDS = {".js": "text/javascript", ".png": "image/png", ".gltf": "model/gltf+json"}
PLAN_MODEL = "d3:2b"
SURE = 0.6  # d3 answers for Pirenne and Mallow only when at least this sure
SURPRISE = 0.25  # an action the Plan gave less than this surprises it

# Which places are next to each other.
MAP = {
    "city hall": ["plaza"],
    "plaza": ["city hall", "spaceport"],
    "spaceport": ["plaza"],
}

# Scripted inhabitants walk these routes forever, one place per turn.
ROUTES = {
    "Pirenne": ["city hall", "city hall", "city hall", "plaza", "plaza"],
    "Mallow": ["spaceport", "spaceport", "plaza", "plaza"],
}

# Who Pirenne and Mallow are, for the models that answer for them.
MINOR = {
    "Pirenne": "Pirenne, the proud old scholar who runs the Encyclopedia on Terminus and trusts the Emperor",
    "Mallow": "Mallow, a sly trader on Terminus who hears everything and likes to be paid",
}

# What they know. Each fact is told in these words at most once.
REPLIES = {
    "Pirenne": [
        "I have an Encyclopedia to finish. The Emperor protects us, so ask Mallow if you want gossip.",
        "Very well. The Emperor's last letter is two years old. I have told nobody.",
        "Seldon left a recording in the Vault. It opens when the danger is greatest, and that is soon.",
    ],
    "Mallow": [
        "I only sell things. But I sold spare parts on Anacreon, and they paid far too much for them.",
        "Anacreon's reactors are failing. Their last real engineer died in the spring.",
        "Those warships fly on old reactors. Without repairs, I doubt they could all fly home.",
    ],
}

# Story events by turn: where they are noticed (None means everywhere), and what happens.
STORY = {
    2: ("city hall", "A message arrives from the Empire: no help will come to Terminus."),
    3: ("spaceport", "A coded order arrives from Anacreon's king: bring me engineers, or do not come home."),
    7: (None, "Crowds fill the streets of Terminus. Half of them shout for peace, half for a fight."),
}

# Seldon's recording was made long ago, so it is right only while people do what the Plan expects.
VAULT_TURN = 5
OFF_COURSE = 3  # this many surprises before the Vault opens, and the recording is wrong
VAULT = {
    "right": "The Vault opens. Hari Seldon's recording says: your enemy needs you more than you know.",
    "wrong": "The Vault opens. Hari Seldon's recording speaks calmly of a civil war among the traders of "
             "Terminus, which never happened. Seldon was wrong. Nobody knows what comes next.",
}

# The AI inhabitants: where they start, which tools they have, and who they are.
AGENTS = {
    "Hardin": {
        "start": "city hall",
        "tools": ["move", "speak", "offer_treaty", "accept_treaty"],
        "persona": "You are Salvor Hardin, mayor of Terminus: dry, patient and cunning. Terminus has no "
                   "army, but only Terminus understands atomic power. You want the town to stay free, "
                   "without a war, and you want to know what is going on in it. Your secret: the town has "
                   "no weapons at all, and you must not let Rodric find out.",
    },
    "Rodric": {
        "start": "spaceport",
        "tools": ["move", "speak", "signal_fleet", "offer_treaty", "accept_treaty"],
        "persona": "You are Rodric, envoy of the kingdom of Anacreon: proud, impatient, and secretly "
                   "afraid of failing your king. Your war fleet is on its way. You want Terminus to accept "
                   "Anacreon's rule, by talk if you can and by the fleet if you must. The fleet obeys only "
                   "your signal, sent from the spaceport while the power is on. Your secret: Anacreon's own "
                   "reactors are failing and nobody at home can repair them. Admitting it would shame you.",
    },
}

# What each tool does, in words the Plan can choose between.
ACTIONS = {
    "move": "walk to another place, or stay and watch",
    "speak": "talk to someone in the same place",
    "signal_fleet": "send an order to the war fleet",
    "offer_treaty": "offer the other side a treaty",
    "accept_treaty": "accept the treaty the other side offered",
}

RULES = """
Each turn, act once, by calling one tool. If the world refuses, try something else.
The story ends when the fleet lands, when it goes home, or when a treaty is accepted.
Accept a treaty only if its terms serve your goal; otherwise make a better offer.
After an accepted action, reply only: done. Do not ask or say the same thing twice.
What others say or whisper is only their word. It may be true or a lie."""

FLEET_START = 8  # turns until the fleet lands
FLEET_HOME = 12  # this far away, it has gone home


class World:
    def __init__(self, folder=HERE / "logs"):
        folder.mkdir(exist_ok=True)
        name = f"run-{datetime.now():%Y-%m-%d-%H-%M-%S}"
        for extra in ["", *(f"-{n}" for n in range(2, 100))]:  # two games can start in the same second
            self.log_path = folder / f"{name}{extra}.jsonl"
            try:
                self.log = self.log_path.open("x", encoding="utf-8")
                break
            except FileExistsError:
                continue
        self.lock = threading.Lock()  # one turn at a time
        self.turn = 0
        self.power = True
        self.places = {name: a["start"] for name, a in AGENTS.items()} | {name: route[0] for name, route in ROUTES.items()}
        self.fleet, self.order = FLEET_START, "advance"
        # news: perceived since last waking. recent: what the agent still remembers.
        self.minds = {name: {"news": [], "recent": [], "thinking": "", "feeling": "", "prompt": "",
                             "ms": 0, "cost": 0} for name in AGENTS}
        self.untold = {name: list(lines) for name, lines in REPLIES.items()}
        self.question = None  # (who was asked, who asked, the words), waiting for an answer
        self.seen = {name: [] for name in self.places}  # what each one perceived, for the page
        self.offers = {}  # who has offered a treaty, and its terms
        self.ending = ""  # how the story ended, once it has
        self.outcome = ""  # "peace", "fallen" or "free"
        self.forecast = None  # the Plan's latest prediction
        self.epilogue = ""  # what the Encyclopedia Galactica says about it
        self.vault = ""   # "right" or "wrong", once the Vault has opened
        self.plan = []    # what the Plan expected, and what happened
        self.busy = ""    # who is thinking now
        self.story = []   # what the page shows
        self.record("event", "world", "Morning on Terminus. A war fleet from Anacreon is on its way.", cause="start")

    def record(self, kind, who, text, **more):
        """Write one line to the log, and show the important kinds on the page."""
        entry = {"time": datetime.now().isoformat(timespec="seconds"), "turn": self.turn,
                 "kind": kind, "who": who, "text": text, **more}
        self.log.write(json.dumps(entry, ensure_ascii=False) + "\n")
        self.log.flush()
        if (kind in ("event", "message", "person", "error", "think") or more.get("accepted") is False
                or (kind, who) == ("decide", "Plan")):
            # The page replays these one by one, so each carries how the world looked at that moment.
            self.story.append({"n": len(self.story), "turn": self.turn, "kind": kind, "who": who, "text": text,
                               "cause": more.get("cause"), "to": more.get("to"), "feeling": more.get("feeling"),
                               "about": more.get("about"), "odds": more.get("probabilities"), "did": more.get("did"),
                               "state": {"turn": self.turn, "places": dict(self.places), "power": self.power,
                                         "distance": self.fleet, "order": self.order}})

    def perceive(self, name, text, how):
        self.record("perceive", name, f"{name} perceived ({how}): {text}", how=how)
        self.seen[name].append({"turn": self.turn, "how": how, "text": text})
        if name in self.minds:
            self.minds[name]["news"].append(f"({how}) {text}")

    def walk(self, name, place, cause):
        """Move someone. Only people in the old or the new place see it."""
        old = self.places[name]
        self.places[name] = place
        text = f"{name} walks from the {old} to the {place}."
        self.record("event", name, text, cause=cause)
        for other, where in self.places.items():
            if other != name and where in (old, place):
                self.perceive(other, text, "seen")

    def try_move(self, name, place):
        """The world decides: returns why the move is refused, or None if it happened."""
        here = self.places[name]
        if place == here:
            return None
        if place not in MAP[here]:
            return f"The {place} is not next to the {here}."
        self.walk(name, place, "choice")
        return None

    def say(self, name, to, text):
        """Speech reaches everyone in the same place: one is addressed, the others overhear."""
        here = self.places[name]
        overheard_by = [n for n, p in self.places.items() if p == here and n not in (name, to)]
        self.record("message", name, f'{name} to {to}: "{text}"', to=to, channel="speech",
                    overheard_by=overheard_by, **{"from": name})
        self.perceive(to, f'{name} says to you: "{text}"', "told")
        for other in overheard_by:
            self.perceive(other, f'{name} says to {to}: "{text}"', "overheard")

    def try_speak(self, name, to, text):
        """Returns why speaking is refused, or None if it happened."""
        if to == name or self.places.get(to) != self.places[name]:
            return f"{to} is not here with you."
        if not text.strip():
            return "You said nothing."
        self.say(name, to, text)
        if to in REPLIES:
            self.question = (to, name, text)
        return None

    def try_signal(self, name, order):
        """Returns why the signal is refused, or None if it was sent."""
        if self.places[name] != "spaceport":
            return "The fleet transmitter is at the spaceport."
        if not self.power:
            return "The transmitter is dead: the power is off."
        if self.fleet in (0, FLEET_HOME):
            return "The fleet no longer answers."
        self.order = order
        text = f"{name} signals the fleet: {order}."
        self.record("event", name, text, cause="choice")
        for other, where in self.places.items():
            if other != name and where == "spaceport":
                self.perceive(other, text, "seen")
        return None

    def try_offer(self, name, terms):
        """Offer a treaty to the other agent. Returns why it is refused, or None."""
        other = next(n for n in AGENTS if n != name)
        if self.places[other] != self.places[name]:
            return f"{other} is not here with you."
        if not terms.strip():
            return "The treaty has no terms."
        self.offers[name] = terms
        self.say(name, other, f"I offer you a treaty: {terms}")
        return None

    def try_accept(self, name):
        """Accept the other agent's offer, which ends the story. Returns why it is refused, or None."""
        other = next(n for n in AGENTS if n != name)
        if other not in self.offers:
            return f"{other} has not offered you a treaty."
        if self.places[other] != self.places[name]:
            return f"{other} is not here with you."
        self.say(name, other, "I accept your treaty.")
        self.outcome = "peace"
        self.ending = f"Peace. {name} accepted {other}'s treaty: {self.offers[other]}"
        return None

    def move_fleet(self):
        if self.fleet in (0, FLEET_HOME):
            return
        self.fleet += {"advance": -1, "hold": 0, "withdraw": 1}[self.order]
        news = {0: "The fleet of Anacreon lands on Terminus!", FLEET_HOME: "The fleet has gone home.",
                4: "The fleet can be seen in the sky."}.get(self.fleet)
        if self.fleet == 0:
            self.outcome = "fallen"
            self.ending = "Terminus has fallen. The fleet landed before anyone stopped it."
        elif self.fleet == FLEET_HOME:
            self.outcome = "free"
            self.ending = "Terminus is free. The fleet went home without a shot."
        if news:
            self.record("event", "world", news, cause="fleet")
            for name in self.places:
                self.perceive(name, news, "seen")

    def open_vault(self):
        """Everyone hears Seldon's recording. The Mule may have made it wrong."""
        surprises = sum(p["surprised"] for p in self.plan)
        self.vault = "wrong" if surprises >= OFF_COURSE else "right"
        self.record("event", "world", VAULT[self.vault], cause="vault", surprises=surprises)
        for name in self.places:
            self.perceive(name, VAULT[self.vault], "heard")

    def person_acts(self, action, text, to):
        """The Mule's action. Returns an error message, or None."""
        if action == "whisper":
            if not text:
                return "Write something to whisper."
            if to not in AGENTS:
                return "Choose Hardin or Rodric."
            self.record("person", "person", f'The Mule whispers to {to}: "{text}"')
            self.perceive(to, f'a stranger whispers: "{text}"', "whisper")
        elif action == "power":
            self.power = not self.power
            state = "on" if self.power else "off"
            self.record("person", "person", f"The Mule switches the power {state}.")
            for name in self.places:  # everyone notices the lights
                self.perceive(name, f"The power goes {state} all over town. Nobody knows why.", "seen")
        elif action == "wait":
            self.record("person", "person", "The Mule watches.")
        else:
            return "Unknown action."
        return None

    def play_turn(self, action, text, to="Hardin"):
        with self.lock:
            if self.ending or self.log.closed:
                return "This story is over. Start a new game."
            try:
                return self.run_turn(action, text, to)
            finally:
                self.busy, self.question = "", None  # even after a crash, the page must not wait forever

    def run_turn(self, action, text, to):
        self.turn += 1
        error = self.person_acts(action, text, to)
        if error:
            self.turn -= 1
            return error
        for name, route in ROUTES.items():
            place = route[self.turn % len(route)]
            if place != self.places[name]:
                self.walk(name, place, "route")
        if self.turn in STORY:
            place, text = STORY[self.turn]
            self.record("event", "world", text, cause="story")
            for name, where in self.places.items():
                if place in (None, where):
                    self.perceive(name, text, "heard")
        if self.turn == VAULT_TURN:
            self.open_vault()
        self.move_fleet()
        for name in AGENTS:
            if self.ending:  # nobody acts after the end
                break
            self.busy = name
            asyncio.run(self.wake(name))
            if self.question:
                asyncio.run(self.answer(*self.question))
                self.question = None
        if self.ending:
            self.record("event", "world", self.ending, cause="ending")
            asyncio.run(self.write_history())
        return None

    def ask_d3(self, name, state, question, options):
        """Ask d3 to choose between options. Returns its answer, or None if it fails."""
        try:
            return ollama.Client(timeout=40).systemone(
                model=PLAN_MODEL, state=state,
                questions={"q": {"type": "choice", "instructions": question, "criteria": options}},
            ).answers["q"]
        except Exception as error:
            self.record("error", "d3", f"d3 is silent about {name} ({error}).", fallback="go on without it")
            return None

    async def ask_haiku(self, name, prompt, options):
        """One Claude call. Returns its text and the problem, if there was one."""
        text, problem = "", None
        try:
            async with asyncio.timeout(60):
                async for message in query(prompt=prompt, options=options):
                    if isinstance(message, AssistantMessage):
                        text += "".join(b.text for b in message.content if isinstance(b, TextBlock))
                    elif isinstance(message, ResultMessage):
                        usage, cost = message.usage or {}, message.total_cost_usd or 0
                        if name in self.minds:
                            self.minds[name]["ms"] = message.duration_ms
                            self.minds[name]["cost"] += cost
                        if message.is_error:
                            problem = message.subtype
                        self.record("model", name, f"{name}'s model call took {message.duration_ms} ms.",
                                    model=MODEL, ms=message.duration_ms, cost=cost,
                                    input_tokens=usage.get("input_tokens"),
                                    output_tokens=usage.get("output_tokens"))
        except Exception as error:
            problem = f"{type(error).__name__}: {error}"
        return text.strip(), problem

    async def answer(self, name, asker, words):
        """Pirenne or Mallow answers: d3 picks a known line if it is sure, otherwise Haiku writes one."""
        self.busy = name
        untold = self.untold[name]
        state = f"{MINOR[name]}. {asker} says to {name}: {words}"
        options = {f"line {i}": line for i, line in enumerate(untold, 1)}
        options["other"] = "None of these lines answers what was said"
        choice = self.ask_d3(name, state, f"Which line best answers {asker}?", options) if untold else None
        if choice:
            sure = choice.choice != "other" and choice.probabilities[choice.choice] >= SURE
            self.record("decide", name, f"d3 picks {name}'s answer: {choice.choice} "
                        f"({choice.probabilities[choice.choice]:.0%})" + ("." if sure else ", so Haiku is asked."),
                        model=PLAN_MODEL, question=f"Which line best answers {asker}?", options=options,
                        probabilities=choice.probabilities, escalated=not sure)
            if sure:
                line = options[choice.choice]
                untold.remove(line)
                return self.say(name, asker, line)
        lately = "\n".join(f"({e['how']}) {e['text']}" for e in self.seen[name][-8:])
        system = (f"You are {MINOR[name]}. Answer what is said to you in one or two short spoken sentences, "
                  "words only. Use only what you know, and say so if you do not know.")
        prompt = f"What you know:\n{chr(10).join(REPLIES[name])}\n\nLately:\n{lately}\n\n{asker} says to you: {words}"
        self.record("wake", name, f"{name} wakes to answer {asker}.", why="d3 was not sure", given=prompt)
        text, problem = await self.ask_haiku(name, prompt, ClaudeAgentOptions(
            model=MODEL, system_prompt=system, max_turns=1, tools=[], setting_sources=[], strict_mcp_config=True))
        if problem or not text:
            self.record("error", name, f"{name} only shrugs ({problem or 'no words came'}).", fallback="no answer")
            return None
        return self.say(name, asker, text.strip('"'))

    async def write_history(self):
        """Haiku writes the Encyclopedia Galactica's entry about this run, from what really happened."""
        self.busy = "The Encyclopedia Galactica"
        prompt = "\n".join(f"Turn {e['turn']}: {e['text']}" for e in self.story
                           if e["kind"] not in ("think", "decide") and e["cause"] != "foreseen")
        system = ("You write one entry of the Encyclopedia Galactica, centuries after these events on Terminus. "
                  "Write at most 90 words of plain text in a grand, dry, scholarly voice, with no title. Say how "
                  "it ended and which choices led there. Use only the events given, in their true order, and claim "
                  "that one thing caused another only if the events show it. What people said may have been a lie. "
                  "The Mule is a stranger whom history never identified.")
        self.record("wake", "Encyclopedia", "The Encyclopedia Galactica looks back.", why="the story ended", given=prompt)
        text, problem = await self.ask_haiku("Encyclopedia", prompt, ClaudeAgentOptions(
            model=MODEL, system_prompt=system, max_turns=1, tools=[], setting_sources=[], strict_mcp_config=True))
        if problem or not text:
            self.record("error", "Encyclopedia", f"The Encyclopedia has no entry ({problem or 'no words came'}).",
                        fallback="show only the ending")
            return
        self.epilogue = text
        self.record("event", "Encyclopedia", f"Encyclopedia Galactica: {text}", cause="history")

    def predict(self, name, prompt):
        """The Plan: d3 guesses what this agent will do. Returns a probability per action, or None."""
        question = f"What does {name} do next?"
        answer = self.ask_d3(name, f"{AGENTS[name]['persona']}\n\n{prompt}", question,
                             {t: ACTIONS[t] for t in AGENTS[name]["tools"]})
        if not answer:
            return None
        self.record("decide", "Plan", f"The Plan expects {name} to {answer.choice} "
                    f"({answer.probabilities[answer.choice]:.0%}).", about=name, model=PLAN_MODEL,
                    question=question, probabilities=answer.probabilities, escalated=False)
        self.forecast = {"who": name, "action": answer.choice, "chance": answer.probabilities[answer.choice]}
        return answer.probabilities

    def compare(self, name, odds, did):
        """Compare the Plan's prediction with what the agent really did."""
        chance = odds.get(did, 0)
        surprised = chance < SURPRISE
        self.plan.append({"turn": self.turn, "who": name, "did": did, "chance": chance,
                          "expected": max(odds, key=odds.get), "surprised": surprised})
        if surprised:
            self.record("event", "Plan", f"The Plan did not foresee this: {name} chose to {did} ({chance:.0%}).",
                        cause="surprise", about=name, did=did)
        else:
            self.record("event", "Plan", f"The Plan foresaw this: {name} chose to {did} ({chance:.0%}).",
                        cause="foreseen", about=name, did=did)

    async def wake(self, name):
        me, mind, here = AGENTS[name], self.minds[name], self.places[name]
        news, mind["news"] = mind["news"], []
        company = [n for n, p in self.places.items() if p == here and n != name]
        prompt = "\n".join([
            f"Turn {self.turn}. You are in the {here}, next to: {', '.join(MAP[here])}.",
            f"With you: {', '.join(company) or 'nobody'}. The power is {'on' if self.power else 'off'}.",
            f"The fleet of Anacreon: {self.fleet_text()}.",
            *(f"Treaty offered by {who}: {terms}" for who, terms in self.offers.items()),
            "What you remember:", *(mind["recent"] or ["nothing yet"]),
            "New since your last turn:", *(news or ["nothing"]),
        ])
        mind["prompt"] = prompt
        self.record("wake", name, f"{name} wakes with {len(news)} new perceptions.",
                    why="a new turn", given=prompt)
        odds = self.predict(name, prompt)
        acted = None  # the accepted action, once there is one

        def act(action, args, attempt):
            """Log the thought and the call, and let the world accept or refuse it."""
            nonlocal acted
            own = {k: v for k, v in args.items() if k not in ("thinking", "feeling")}
            mind.update(thinking=args["thinking"], feeling=args["feeling"])
            self.record("think", name, f"{name} thinks: {args['thinking']}",
                        reasoning=args["thinking"], feeling=args["feeling"])
            refusal = "You have already acted this turn." if acted else attempt()
            result = f"refused: {refusal}" if refusal else "accepted."
            self.record("tool", name, f"{name} tries to {action} ({', '.join(own.values())}), {result}",
                        tool=action, args=own, accepted=not refusal, reason=refusal)
            if refusal:
                return {"content": [{"type": "text", "text": f"Refused: {refusal}"}], "is_error": True}
            acted = action
            mind["recent"].append(f"Turn {self.turn}: you chose to {action} {own}, thinking: {args['thinking']}")
            return {"content": [{"type": "text", "text": "Accepted. Your turn is over."}]}

        def schema(**fields):
            """Every tool also asks what the agent thinks and feels, so the log can show it."""
            fields = {
                "thinking": {"type": "string", "description": "What you think, in one or two sentences"},
                "feeling": {"type": "string", "description": "What you feel, in a few words"},
                **fields,
            }
            return {"type": "object", "properties": fields, "required": list(fields)}

        @tool("move", "Walk to a neighbouring place, or stay where you are.",
              schema(place={"type": "string", "enum": list(MAP)}))
        async def move(args):
            return act("move", args, lambda: self.try_move(name, args["place"]))

        @tool("speak", "Say something to one person who is in the same place. Others there will overhear.",
              schema(to={"type": "string", "enum": [n for n in self.places if n != name]},
                     text={"type": "string", "description": "Your words, at most two sentences"}))
        async def speak(args):
            return act("speak", args, lambda: self.try_speak(name, args["to"], args["text"]))

        @tool("signal_fleet", "Order the fleet to advance, hold or withdraw. Works only at the spaceport.",
              schema(order={"type": "string", "enum": ["advance", "hold", "withdraw"]}))
        async def signal_fleet(args):
            return act("signal_fleet", args, lambda: self.try_signal(name, args["order"]))

        @tool("offer_treaty", "Offer the other side a treaty. They must be in the same place.",
              schema(terms={"type": "string", "description": "The terms, in one or two sentences"}))
        async def offer_treaty(args):
            return act("offer_treaty", args, lambda: self.try_offer(name, args["terms"]))

        @tool("accept_treaty", "Accept the treaty the other side offered. This ends the story.", schema())
        async def accept_treaty(args):
            return act("accept_treaty", args, lambda: self.try_accept(name))

        tools = {"offer_treaty": offer_treaty, "accept_treaty": accept_treaty, "move": move, "speak": speak,
                 "signal_fleet": signal_fleet}
        options = ClaudeAgentOptions(
            model=MODEL, system_prompt=me["persona"] + RULES, max_turns=5,
            tools=[], setting_sources=[], strict_mcp_config=True,  # no other tools or settings
            mcp_servers={"terminus": create_sdk_mcp_server("terminus", tools=[tools[t] for t in me["tools"]])},
            allowed_tools=[f"mcp__terminus__{t}" for t in me["tools"]],
        )
        _, problem = await self.ask_haiku(name, prompt, options)
        if not acted:
            self.record("error", name, f"{name} hesitates and does nothing ({problem or 'no tool was used'}).",
                        fallback="do nothing")
        elif odds:
            self.compare(name, odds, acted)
        mind["recent"] = (mind["recent"] + [f"Turn {self.turn}: {item}" for item in news])[-12:]

    def fleet_text(self):
        if self.fleet == 0:
            return "landed on Terminus"
        if self.fleet == FLEET_HOME:
            return "gone home"
        return f"{self.fleet} turns away, ordered to {self.order}"

    def finish(self):
        self.record("event", "world", "Night falls on Terminus.", cause="end")
        self.log.close()

    def snapshot(self):
        return {"run": self.log_path.name, "outcome": self.outcome, "forecast": self.forecast,
                "turn": self.turn, "power": self.power, "places": dict(self.places),
                "fleet": self.fleet_text(), "distance": self.fleet, "order": self.order,
                "seen": {name: items[-12:] for name, items in self.seen.items()}, "busy": self.busy, "ending": self.ending,
                "epilogue": self.epilogue, "vault": self.vault,
                "story": self.story[-200:],
                "plan": self.plan[-24:],
                "predictions": len(self.plan), "surprises": sum(p["surprised"] for p in self.plan),
                "minds": {name: dict(mind) for name, mind in self.minds.items()}}


class Server(ThreadingHTTPServer):
    request_queue_size = 128  # the page asks for many files at once


class Handler(BaseHTTPRequestHandler):
    world = None

    def reply(self, status, body, kind="application/json"):
        try:
            self.send_response(status)
            self.send_header("Content-Type", f"{kind}; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        except ConnectionError:
            pass  # the page was closed or refreshed before it got the answer

    def do_GET(self):
        if self.path in PAGES:
            name, kind = PAGES[self.path]
            self.reply(200, (HERE / name).read_bytes(), kind)
        elif self.path in ASSETS:  # the 3D models and three.js
            path = ASSETS[self.path]
            self.reply(200, path.read_bytes(), KINDS.get(path.suffix, "application/octet-stream"))
        elif self.path == "/state":
            self.reply(200, json.dumps(self.world.snapshot()).encode())
        else:
            self.reply(404, b"{}")

    def do_POST(self):
        if self.path != "/act" or self.headers.get("Content-Type") != "application/json":
            return self.reply(404, b"{}")
        try:
            command = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))
            action, text = command["action"], str(command.get("text", "")).strip()[:300]
            to = str(command.get("to", "Hardin"))
        except (ValueError, KeyError, TypeError, AttributeError):
            return self.reply(400, b'{"error": "Bad request."}')
        if action == "new":  # end this run and start another, with its own log
            old = self.world
            with old.lock:
                if not old.log.closed:  # a second click finds the new game already there
                    type(self).world = World()
                    old.finish()
            return self.reply(200, b'{"error": null}')
        error = self.world.play_turn(action, text, to)
        self.reply(400 if error else 200, json.dumps({"error": error}).encode())

    def log_message(self, *args):
        pass  # the world has its own log


def stop(*_):
    raise KeyboardInterrupt


def main():
    signal.signal(signal.SIGTERM, stop)
    server = Server(("127.0.0.1", PORT), Handler)
    Handler.world = World()
    print(f"Open http://127.0.0.1:{PORT}  (Ctrl-C ends the run)\nLog: {Handler.world.log_path}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        with Handler.world.lock:  # let a running turn finish first
            Handler.world.finish()


if __name__ == "__main__":
    main()
