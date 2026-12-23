# How the models on this PC fit into SI

- `server.mjs` starts one engine, one hub and one picture maker. The engine and the maker share the graphics card, so each makes room for the other: a model is put away before a picture is drawn, and ComfyUI is closed before a model loads. A model that is answering is never stopped for a picture.
- `chat.mjs`: a chat is local when its model starts with `file:`, `ollama:`, `lmstudio:` or `server1:`. It then runs `agent.mjs` in place of claude.exe, with the same words and the same way of talking. A chat never moves between Claude and a local model, because each side keeps its own saved chats; the page starts a new chat for that.
- `sessions.mjs` reads saved chats from both places. `runs` is the model a local chat was held with.
- `models.js` is the Models page, `create.js` the Create page.
- Nothing is downloaded or deleted without a click. SI only deletes models it downloaded itself.
- Tests can pass stand-ins in `SI_TEST_ENGINE`, `SI_TEST_HUB` and `SI_TEST_COMFY`.

## What the agent takes

The same words as claude.exe. It uses `--model`, `--permission-mode`, `--resume`, `--session-id`, `--append-system-prompt`, `--include-partial-messages`, `--no-session-persistence` and `--max-turns`. Others are ignored. Its own:

| Word | Meaning |
|---|---|
| `--server URL` | Where the model is. Without it the agent starts an engine of its own |
| `--data-dir FOLDER` | Where chats go. Usual: `~/.si/local`. A OneDrive folder is refused |
| `--context N` | Most room to use for a chat |
| `SI_LOCAL_KEY` | The key for the server. It is not passed on to commands the model runs |

`control_request` can be `initialize`, `interrupt`, `set_model` and `set_permission_mode` (`manual`, `default`, `acceptEdits`, `auto`, `plan`). Anything else gets an error answer.

## What is different from claude.exe

- `can_use_tool` has one more field when there is something to say: `request.decision_reason`, a short plain sentence such as "This is outside the project folder." It is worth showing on the card.
- `system/status` with `status: 'loading'` means the model is being loaded, and `'compacting'` that the chat is being summed up. After a yes to a plan, `permissionMode` in it gives the new mode, so the picker can follow. It goes back to the mode that was on before plan.
- There is no bypass mode, no MCP, no web search, no skills, hooks or commands of your own. Only `/compact` works as a command.
- `total_cost_usd` is always 0. The numbers in `usage` are real.
- After three times no in a row, the model has to stop and say what it needs.
- With `parent_tool_use_id` set, a message is from a helper, as with claude.exe.
- `cd <project folder> &&` at the start of a command is left out, because commands start there anyway. The card shows what will really run.
- Notes SI writes to the model start with `[Note from SI, not from the user:`. They are saved with `isMeta: true` and never sent to SI.
- `HERE` in `chat.mjs` is what a local model is told about SI. Only the first 1,500 letters are used, and none in chats under 8,000.

## engine.mjs

| Call | What it does |
|---|---|
| `await models({ fresh })` | Every model: `id, name, source, where, size, quant, params, context, tools, thinks, vision, loaded, fit`. `fit.state` is `card`, `some` or `big`, and `fit.words` says it in plain words |
| `settings(id)` | The settings of one model |
| `set(id, changes)` | Changes some. Gives `{ settings, wrong, again }`. `wrong` lists what wasn't allowed. `again` means the model is loaded again at the next message |
| `setFolders([...])` | More folders to look for models in |
| `setServers([{ name, url, key }])` | Servers you already run. Keys are not saved, so give them again each time SI starts |
| `await load(id)`, `await unload(id)` | Load now, or give the memory back now |
| `running` | A Map of what is loaded |

`new Engine({ data, folders, exe, servers, say, ollama, lmstudio })`. `exe` is the path or folder of `llama-server`, if it isn't in a usual place.

| Setting | Values | Usual |
|---|---|---|
| `context` | 0 for automatic, or 1,024 and up | 0 |
| `layers` | `auto`, `all`, or a number | `auto` |
| `temperature` | 0 to 2 | 0.3 |
| `topP` | 0.01 to 1 | 0.95 |
| `repeat` | 0.5 to 2 | 1.05 |
| `think` | `auto`, `on`, `off` | `auto` |
| `answer` | 0 for automatic, or 128 and up | 0 |
| `keep` | Minutes, or -1 to keep it loaded | 10 |
| `eyes` | `true` or `false`: load the part that sees pictures | `true` |

`say('model', { id, name, state, why, context })` tells when a model is `loading`, `ready`, `failed` or `off`. With automatic length it uses up to 32,768 and leaves some graphics memory free.

## hub.mjs

| Call | What it does |
|---|---|
| `await search(words, { limit, sort })` | Models: `id, name, by, license, gated, link, downloads, likes, updated, context, size, fit` |
| `await facts(id)` | The same, with `files`: `file, name, quant, size, fit, here, eyes`. `skipped` counts files that could carry programs |
| `await start(id, file)` | Starts a download. **Call this only from the user's own click** |
| `pause(id)`, `resume(id)`, `cancel(id)` | For one download |
| `downloads()` | All of them, also from before SI was closed |

`say('download', { id, name, state, done, total, speed, left, words, why })` tells how it goes. `state` is `going`, `checking`, `paused`, `done`, `failed`, `cancelled` or `gone`. Show `words` as it is. Models go to `~/.si/models`, where the engine finds them. After `done`, call `engine.models({ fresh: true })`.

A model with terms to accept gives an error with `error.link`, the page to open. There is no sign-in and no token anywhere. A model that sees pictures needs a second file, the one with `eyes: true`, so offer both.

## Known limits

- Ollama and LM Studio were only tested against stand-ins, not the real programs.
- Only Windows with an NVIDIA card was tried. The code for Mac, Linux and other cards is there but has never run.
- When SI ends the agent by force while a command runs, that command may keep running. Send `interrupt` first, or close stdin and give it a few seconds.
- Hugging Face search was tried for real, but downloads only against a pretend hub.
- A model file is checked when it is downloaded, not each time it is loaded.
