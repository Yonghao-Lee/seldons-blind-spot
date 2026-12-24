# Seldon's Blind Spot

*The Plan predicts everyone. Except you.*

A 3D browser game with AI characters, set in the town of Terminus from Isaac Asimov's *Foundation* and drawn like a 1950s science-fiction cover.

![The Plan predicts what Rodric will do](docs/plan.png)

A war fleet is eight turns away from the town of Terminus. Mayor Hardin wants to keep the town free, the envoy Rodric wants it to surrender, and both are hiding something. You are the Mule, the stranger nobody predicted. You can whisper to someone (the truth or a lie), cut the power, or just watch.

Before Hardin or Rodric acts, a local model predicts what they will do. The golden threads show its guess. When they do something it thought unlikely, the threads shatter. Surprise it three times before turn 5, and Hari Seldon's famous recording turns out to be wrong.

![The crowd gathers as the fleet arrives](docs/crowd.png)

## Who decides what

| Part | Run by |
|---|---|
| Hardin and Rodric: what they think, say and do | Claude Haiku, through the Claude Agent SDK |
| Seldon's Plan: the chance of each possible move | `d3:2b`, a local model in Ollama |
| Pirenne's and Mallow's answers | `d3:2b` picks a prepared line if it is at least 60% sure, otherwise Claude Haiku writes one |
| The rules, the fleet, the walking routes, who sees and hears what | plain Python |
| The Mule | you |

Characters only know what they saw, heard or were told. They act by calling tools, and the world can refuse: Rodric can signal the fleet only from the spaceport, and only while the power is on.

## Run it

You need Python 3.11 or newer, [Ollama](https://ollama.com) running with the `d3:2b` model, a Claude login that the Agent SDK can use, and a browser with WebGL 2.

```sh
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
.venv/bin/python terminus.py
```

Then open http://127.0.0.1:8010. Each game calls Claude, which uses your Claude account. Without `d3` the game still runs, but there are no predictions.

Drag to move the camera, right-drag to turn it and scroll to zoom. Click a character to read their mind in the journal. Every run is saved in `logs/`.

## The files

- `terminus.py`: the world, its rules, the AI characters and the web server
- `game.html`, `game.js`: the page, which replays each turn
- `scene.js`: the 3D town and the printed look
- `sound.js`: music and sounds, made in the browser
- `assets/`: three.js (MIT) and the KayKit models (CC0), listed in `assets/CREDITS.txt`

Made by Yonghao Lee, with Claude Code. This is a fan project, not connected to Asimov's estate or publishers.
