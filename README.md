# SI

A glassy desktop app for Windows 11 that puts your Claude Code chats, AI models that run on your own PC, and a 3D map of your files in one window.

Free and open source, under the MIT license.

![SI with a chat about a bakery's menu page on the right, a 3D map of the project folders in the middle, and the sidebar with projects on the left](docs/chat.png)

*The pictures use a made-up PC.*

## What it does

- **Chats with Claude**, through the Claude Code that's already on your PC. You see each step in plain words, and it asks before it changes anything. Chats you started in Claude show up too.
- **Chats with a model on your own PC.** It reads and changes files, runs commands, keeps a task list and remembers things about a project, and it asks first in the same way. Nothing you write leaves your PC unless you say yes to a web page or a command that uses the internet.
- **Models**: search Hugging Face, see what fits your graphics card, download with one click, and change settings such as creativity and chat length.
- **Create**: make pictures on your own graphics card.
- **A 3D map of your files** that shows where work is going on.
- **Projects, artifacts, plugins, a browser** and an overview of each chat: files it made, what's running, notes and use.
- **Dictation and voice calls**, with speech that runs on your PC.
- **Your look**: your own background pictures, and a slider for how much glass you want.

![The models page, with models on this PC at the top and models from Hugging Face below](docs/models.png)

![The page for making pictures, with a gallery of six landscapes](docs/create.png)

## Install

You need Windows 11 and [Node.js 24](https://nodejs.org) or newer.

1. Download this project (**Code**, then **Download ZIP**) and unzip it, or clone it.
2. In that folder, run:

   ```powershell
   node launch.mjs
   ```

3. For a desktop icon, run:

   ```powershell
   powershell -ExecutionPolicy Bypass -File shortcut.ps1
   ```

4. On the **Files** page, choose **Change folder** to pick the folder you work in. Until you do, SI uses your Documents folder.

### What it works with

You need one of the first two. The rest is up to you, and SI finds it by itself in the usual places.

| For | You need |
| --- | --- |
| Chats with Claude | [Claude Code](https://code.claude.com/docs) or the Claude desktop app, signed in |
| Chats with a model on your PC | `llama-server` from [llama.cpp](https://github.com/ggml-org/llama.cpp) in `llama.cpp` in your user folder or on your PATH, or a running [Ollama](https://ollama.com) or [LM Studio](https://lmstudio.ai) |
| Pictures | [ComfyUI](https://github.com/comfyanonymous/ComfyUI) in your user folder or in `C:\ComfyUI`, with FLUX.2 klein or any all-in-one checkpoint |
| Being understood | In `.si\speech` in your user folder: a `parakeet` folder with the Parakeet TDT 0.6B v3 files for [sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx), and a `sherpa` folder with the `sherpa-onnx-node` package |
| A voice | `.si\kokoro` in your user folder: a Python environment with [kokoro-onnx](https://github.com/thewh1teagle/kokoro-onnx), `kokoro-v1.0.onnx` and `voices-v1.0.bin` |

## Good to know

- Models on your own PC are much weaker than Claude. In our tests an 8B model fixed a plain mistake across a few files in 16 seconds, but never found a subtle one in three tries. Check their work.
- SI has been used on one PC, with Windows 11 and an NVIDIA card. Downloading from Hugging Face, Ollama and LM Studio have only been tested against stand-ins.
- Its own window needs two Microsoft WebView2 files that come with the Visual Studio 2022 Build Tools. Without them, SI opens in a Microsoft Edge window, where the Browser page isn't available.
- To list your online databases next to the ones on your PC, make `databases.json` in the `.si` folder:

  ```json
  [{ "name": "Shop orders", "where": "On the web server", "kind": "PostgreSQL", "holds": "Orders from the website." }]
  ```

  SI only shows this list. It never connects to them, so don't put passwords in it.

## Privacy and safety

- There is no account and no tracking. SI keeps its things in the `.si` folder in your user folder.
- Chats with Claude go to Anthropic through Claude Code, the same as when you use it in a terminal. SI starts Claude Code as it is. It has no sign-in of its own and never sees yours.
- SI goes online for Hugging Face only when you search or download there. Pages you open in the Browser page work like in any browser, and it keeps their sign-ins in the `.si` folder.
- The page can only be reached from your own PC, and only by a window that has the key in your `.si` folder. Other people signed in to the same PC can't get in. Don't share `key.txt`.
- AI can make mistakes. Once you say yes to a command, it can do whatever that command can do.

## For developers

| File | What it does |
| --- | --- |
| `launch.mjs`, `build.mjs`, `window.cs` | Build and open the window |
| `server.mjs` | Answers the page, on `127.0.0.1:5230` |
| `chat.mjs`, `sessions.mjs`, `places.mjs`, `about.mjs` | Run chats, and read what Claude keeps on this PC |
| `local/` | The agent for models on your PC. It also works by itself in a terminal: see [local/README.md](local/README.md) |
| `make.mjs`, `pictures.mjs`, `speech.mjs`, `preview.mjs`, `files.mjs` | Pictures, backgrounds, speech, showing files, and the map's folders |
| `app.js`, `side.js`, `talk.js`, `panel.js`, `map.js` and the other `.js` files | The page |
| `test/pretend.mjs` | A made-up PC, for tests and pictures |

Run the tests with `npm test`. They take about 20 seconds and need no graphics card, no internet and no Claude account.

## License

[MIT](LICENSE). SI is an independent project. It is not made by, endorsed by or connected to Anthropic, Hugging Face or any other company named here.
