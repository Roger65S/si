# SI local

An agent that runs on a model on your own PC. It reads and changes files, runs commands, keeps a task list, remembers things about a project, and keeps going when a chat gets long. Nothing you write leaves your PC, unless you say yes to a web page or a command that uses the internet, or you pick a server somewhere else.

It speaks the same language as Claude Code's `-p --input-format stream-json --output-format stream-json`, so SI can start it in the same way. It also works by itself in a terminal.

You need Node 24 or newer. There is nothing to install with npm.

## Start

You need a model file (GGUF) and `llama-server` from [llama.cpp](https://github.com/ggml-org/llama.cpp), or a running Ollama or LM Studio.

```
node agent.mjs                       talk in the terminal, in this folder
node agent.mjs C:\my\project         the same, in another folder
node agent.mjs -p "What is in here?" one answer, then done
node agent.mjs --list                the models it can find
node agent.mjs --help                everything else
```

Model files are looked for in `~/.si/models`, `~/models`, the LM Studio and Hugging Face folders, and any folder you give with `--models-dir`. `llama-server` is looked for in `~/.si/llama.cpp`, `~/llama.cpp`, a few usual places and your PATH. You can also set `SI_LLAMA_SERVER` to its full path.

## What it may do

You choose how much it may do without asking.

| Mode | Without asking |
|---|---|
| `manual` | Look at files in the project folder |
| `acceptEdits` | Also change files in the project folder |
| `auto` | Also run commands that clearly only look at something |
| `plan` | Only look, then show you a plan |

It always asks before it touches anything outside the project folder, deletes something, opens a web page, or runs a command it isn't sure about. Files that change how your tools behave, such as the ones in `.git` or `.vscode`, always need a yes too. These rules are plain code. The model has no say in them.

The rules decide what needs your yes. They are not a locked room: once you say yes to a command, it can do whatever that command can do on your PC.

## Which model

Bigger models do much better. In our own tests an 8B model fixed a plain mistake that ran across a few files in 16 seconds, but never found a subtle rounding mistake in three tries. Give a model a chat length of at least 8,000, and better 16,000 or more.

When a model gets stuck, the agent notices and stops it, and it asks the model to say honestly what is not solved. That can still go wrong, so check the work.

## Where things are kept

Chats, notes and settings are in `~/.si/local`. Notes about a project are plain text files you can read and change. It won't keep chats in OneDrive. Keys for servers you add are never written down.

## The files

| File | What it does |
|---|---|
| `agent.mjs` | The program: SI's way of talking to it, and the terminal |
| `loop.mjs` | One chat: ask the model, do the steps, go on |
| `rules.mjs` | What may happen without asking |
| `tools.mjs`, `search.mjs` | The tools |
| `context.mjs` | Keeps a chat inside the room the model has |
| `repair.mjs` | Puts right the slips smaller models make |
| `store.mjs` | Saved chats and notes |
| `model.mjs` | Talks to the server that runs the model |
| `engine.mjs`, `gguf.mjs` | Finds, starts and stops models |
| `hub.mjs` | Finds and gets models from Hugging Face |

## Tests

```
node --test test/*.test.mjs
```

They use a pretend model and a pretend hub, so they need no graphics card and no internet. They make their own folders in your temp folder and remove them after. Set `SI_TEST_DIR` to use another place.
