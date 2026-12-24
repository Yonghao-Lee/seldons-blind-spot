"""Terminus: a small world after Asimov's Foundation. Run it and open the page it prints.

Mayor Hardin is a Claude agent with two tools, move and speak. Pirenne and Mallow are plain code.
You are the Mule, a stranger who whispers and tampers with the power.
"""
import asyncio
import json
import signal
import threading
from datetime import datetime
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from claude_agent_sdk import ClaudeAgentOptions, ResultMessage, create_sdk_mcp_server, query, tool

HERE = Path(__file__).parent
PORT = 8010
MODEL = "claude-haiku-5-5"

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

# What a scripted inhabitant answers when spoken to.
REPLIES = {
    "Pirenne": "I have an Encyclopedia to finish, Mayor. Ask Mallow, he is always at the spaceport.",
    "Mallow": "I only sell things, Mayor. But strangers have been asking about the power plant.",
}

HARDIN = """You are Salvor Hardin, mayor of Terminus: dry, patient and cunning.
You want to keep the town safe and to know what is going on in it.
Each turn, act once, by calling one tool: move to a neighbouring place (or stay, by naming the place
you are in), or speak to someone who is with you. If the world refuses, try something else.
After an accepted action, reply only: done. Do not ask the same thing twice.
A whisper is only a stranger's word. It may be true or a lie."""


class World:
    def __init__(self, folder=HERE / "logs"):
        folder.mkdir(exist_ok=True)
        self.log_path = folder / f"run-{datetime.now():%Y-%m-%d-%H-%M-%S}.jsonl"
        self.log = self.log_path.open("x", encoding="utf-8")
        self.lock = threading.Lock()  # one turn at a time
        self.turn = 0
        self.power = True
        self.places = {"Hardin": "city hall"} | {name: route[0] for name, route in ROUTES.items()}
        self.news = []    # what Hardin perceived since last waking
        self.recent = []  # what Hardin still remembers
        self.mind = {"thinking": "", "feeling": "", "prompt": "", "ms": 0, "cost": 0}
        self.story = []   # what the page shows
        self.record("event", "world", "Morning on Terminus. The power is on.", cause="start")

    def record(self, kind, who, text, **more):
        """Write one line to the log, and show the important kinds on the page."""
        entry = {"time": datetime.now().isoformat(timespec="seconds"), "turn": self.turn,
                 "kind": kind, "who": who, "text": text, **more}
        self.log.write(json.dumps(entry, ensure_ascii=False) + "\n")
        self.log.flush()
        if kind in ("event", "message", "person", "error") or more.get("accepted") is False:
            self.story.append({"turn": self.turn, "kind": kind, "text": text})

    def perceive(self, name, text, how):
        self.record("perceive", name, f"{name} perceived ({how}): {text}", how=how)
        if name == "Hardin":
            self.news.append(f"({how}) {text}")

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
            self.say(to, name, REPLIES[to])
        return None

    def person_acts(self, action, text):
        """The Mule's action. Returns an error message, or None."""
        if action == "whisper":
            if not text:
                return "Write something to whisper."
            self.record("person", "person", f'The Mule whispers to Hardin: "{text}"')
            self.perceive("Hardin", f'a stranger whispers: "{text}"', "whisper")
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

    def play_turn(self, action, text):
        with self.lock:
            self.turn += 1
            error = self.person_acts(action, text)
            if error:
                self.turn -= 1
                return error
            for name, route in ROUTES.items():
                place = route[self.turn % len(route)]
                if place != self.places[name]:
                    self.walk(name, place, "route")
            asyncio.run(self.wake_hardin())
            return None

    async def wake_hardin(self):
        here, news, self.news = self.places["Hardin"], self.news, []
        company = [n for n, p in self.places.items() if p == here and n != "Hardin"]
        prompt = "\n".join([
            f"Turn {self.turn}. You are in the {here}, next to: {', '.join(MAP[here])}.",
            f"With you: {', '.join(company) or 'nobody'}. The power is {'on' if self.power else 'off'}.",
            "What you remember:", *(self.recent or ["nothing yet"]),
            "New since your last turn:", *(news or ["nothing"]),
        ])
        self.mind["prompt"] = prompt
        self.record("wake", "Hardin", f"Hardin wakes with {len(news)} new perceptions.",
                    why="a new turn", given=prompt)
        acted = False

        def act(action, args, attempt):
            """Log the thought and the call, and let the world accept or refuse it."""
            nonlocal acted
            own = {k: v for k, v in args.items() if k not in ("thinking", "feeling")}
            self.mind.update(thinking=args["thinking"], feeling=args["feeling"])
            self.record("think", "Hardin", f"Hardin thinks: {args['thinking']}",
                        reasoning=args["thinking"], feeling=args["feeling"])
            refusal = "You have already acted this turn." if acted else attempt()
            result = f"refused: {refusal}" if refusal else "accepted."
            self.record("tool", "Hardin", f"Hardin tries to {action} ({', '.join(own.values())}), {result}",
                        tool=action, args=own, accepted=not refusal, reason=refusal)
            if refusal:
                return {"content": [{"type": "text", "text": f"Refused: {refusal}"}], "is_error": True}
            acted = True
            self.recent.append(f"Turn {self.turn}: you chose to {action} {own}, thinking: {args['thinking']}")
            return {"content": [{"type": "text", "text": "Accepted. Your turn is over."}]}

        def schema(**fields):
            """Every tool also asks what Hardin thinks and feels, so the log can show it."""
            fields = {
                "thinking": {"type": "string", "description": "What you think, in one or two sentences"},
                "feeling": {"type": "string", "description": "What you feel, in a few words"},
                **fields,
            }
            return {"type": "object", "properties": fields, "required": list(fields)}

        @tool("move", "Walk to a neighbouring place, or stay where you are.",
              schema(place={"type": "string", "enum": list(MAP)}))
        async def move(args):
            return act("move", args, lambda: self.try_move("Hardin", args["place"]))

        @tool("speak", "Say something to one person who is in the same place. Others there will overhear.",
              schema(to={"type": "string", "enum": list(ROUTES)},
                     text={"type": "string", "description": "Your words, at most two sentences"}))
        async def speak(args):
            return act("speak", args, lambda: self.try_speak("Hardin", args["to"], args["text"]))

        options = ClaudeAgentOptions(
            model=MODEL, system_prompt=HARDIN, max_turns=5,
            tools=[], setting_sources=[], strict_mcp_config=True,  # no other tools or settings
            mcp_servers={"terminus": create_sdk_mcp_server("terminus", tools=[move, speak])},
            allowed_tools=["mcp__terminus__move", "mcp__terminus__speak"],
        )
        problem = None
        try:
            async with asyncio.timeout(60):
                async for message in query(prompt=prompt, options=options):
                    if isinstance(message, ResultMessage):
                        usage = message.usage or {}
                        self.mind["ms"] = message.duration_ms
                        self.mind["cost"] += message.total_cost_usd or 0
                        self.record("model", "Hardin", f"Hardin's model call took {message.duration_ms} ms.",
                                    model=MODEL, ms=message.duration_ms, cost=message.total_cost_usd,
                                    input_tokens=usage.get("input_tokens"),
                                    output_tokens=usage.get("output_tokens"))
        except Exception as error:
            problem = f"{type(error).__name__}: {error}"
        if not acted:
            self.record("error", "Hardin", f"Hardin hesitates and does nothing ({problem or 'no tool was used'}).",
                        fallback="do nothing")
        self.recent = (self.recent + [f"Turn {self.turn}: {item}" for item in news])[-12:]

    def snapshot(self):
        return {"turn": self.turn, "power": self.power, "places": dict(self.places),
                "mind": dict(self.mind), "story": self.story[-60:], "busy": self.lock.locked()}


class Handler(BaseHTTPRequestHandler):
    world = None

    def reply(self, status, body, kind="application/json"):
        self.send_response(status)
        self.send_header("Content-Type", f"{kind}; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/":
            self.reply(200, (HERE / "terminus.html").read_bytes(), "text/html")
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
        except (ValueError, KeyError, TypeError, AttributeError):
            return self.reply(400, b'{"error": "Bad request."}')
        error = self.world.play_turn(action, text)
        self.reply(400 if error else 200, json.dumps({"error": error}).encode())

    def log_message(self, *args):
        pass  # the world has its own log


def stop(*_):
    raise KeyboardInterrupt


def main():
    signal.signal(signal.SIGTERM, stop)
    server = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    Handler.world = world = World()
    print(f"Open http://127.0.0.1:{PORT}  (Ctrl-C ends the run)\nLog: {world.log_path}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        with world.lock:  # let a running turn finish first
            world.record("event", "world", "Night falls on Terminus.", cause="end")


if __name__ == "__main__":
    main()
