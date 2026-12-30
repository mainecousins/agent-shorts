<div align="center">

# agent-shorts

**Your coding agent shows you what it changed, in a short narrated video.**

A 3D presenter walks you through the real diff, the real test run and a real browser check.<br>
If a test or check fails, no video is made.

[![License: MIT](https://img.shields.io/badge/license-MIT-24306b)](LICENSE)
[![Node 20+](https://img.shields.io/badge/node-20%2B-1f7a6d)](https://nodejs.org)
[![Runs locally](https://img.shields.io/badge/runs-on%20your%20PC-d8481b)](#privacy)

[Quick start](#quick-start) · [Use it with Claude Code](#use-it-with-claude-code) · [Your presenter](#your-presenter) · [Leave comments](#leave-comments-on-the-video) · [How it works](#how-it-works)

<img src="docs/hero.webp" width="820" alt="A film made with agent-shorts: the presenter says the cart was adding up wrong, shows the code change, runs four tests, and checks the total in a browser">

<sub>A real film of a real bug fix, shown here without its sound.</sub>

</div>

## A few lines in, a film out

Your agent writes this:

```md
# Cart totals fixed
Your cart was adding up wrong.
[diff src/cart.js]
It ignored quantity. Now it counts.
[run npm test]
All {passed} tests pass.
[web cart.html | type Code = SAVE10 | click Apply | see Total: $40.50]
Here it is in a real browser.
[me]
Want me to commit this?
```

agent-shorts runs the commands, records the browser, speaks the lines, animates the presenter and edits it all together. The film above came from this script.

## Proof, not promises

<table>
<tr>
<td width="33%"><img src="docs/diff.webp" alt="The code change, with removed lines in red and added lines in green"></td>
<td width="33%"><img src="docs/tests.webp" alt="A terminal with four passing tests and a green stamp that says 4 passed"></td>
<td width="33%"><img src="docs/browser.webp" alt="A shopping cart in a browser, with the new total of $40.50 marked as checked"></td>
</tr>
<tr>
<td valign="top"><b>The real diff</b><br>Read from git, or from any two files.</td>
<td valign="top"><b>The real test run</b><br>Run while the film is made. Numbers such as <code>{passed}</code> come from its output.</td>
<td valign="top"><b>A real browser</b><br>Chrome clicks and types. <code>see</code> fails the film when the words are not on the page.</td>
</tr>
</table>

It also shows code, images, before and after, slides, video clips and bullet cards.

## Quick start

You need [Node 20+](https://nodejs.org), [ffmpeg 5.1+](https://ffmpeg.org) and Chrome or Edge.

```sh
git clone https://github.com/mainecousins/agent-shorts
cd agent-shorts
node short.mjs setup      # downloads the voice and tools, about 200 MB, once
node short.mjs demo.md    # makes demo.mp4
```

> [!NOTE]
> Built and tested on Windows 11. macOS and Linux have not been tested yet. There, the sound effects program is built from source, which needs [Rust](https://rustup.rs).

## Use it with Claude Code

```sh
node short.mjs install
```

This adds a skill to `~/.claude/skills`. From then on, Claude Code can send you a video when it finishes a change, in any project. You can also just ask: *"show me what you changed in a video"*.

Any other agent that can run a command can use it too. It reads one script and prints one line of JSON. The format is in [SKILL.md](SKILL.md), and everything rarer is in [REFERENCE.md](REFERENCE.md).

## Three tempos, two shapes

<table>
<tr>
<td width="32%"><img src="docs/fast.webp" alt="The same film at the fast tempo: vertical, with big captions, zooms and emoji"></td>
<td valign="top">

The same script, at the fast tempo.

| Tempo | Feels like | Good for |
|---|---|---|
| `slow` | A patient walkthrough | Big changes, learning |
| `balanced` | A quick update | Most changes |
| `fast` | TikTok and Shorts | Sharing |

```sh
node short.mjs demo.md --tempo fast
node short.mjs demo.md --size both
node short.mjs demo.md --music off
```

`--size` takes `16:9`, `9:16` or `both`. The music is composed for each film, so new scenes land on the beat.

</td>
</tr>
</table>

## Your presenter

<img src="docs/presenters.webp" alt="Five presenters with different hair, skin, glasses and hoodies">

```sh
node short.mjs look --edit                # design one on a live page
node short.mjs look --seed 7              # or let a number pick
node short.mjs look --project --seed 7    # a presenter for this project only
```

<details>
<summary><b>See the design page</b></summary>
<br>
<img src="docs/designer.webp" alt="The design page: a large presenter, with choices for skin, hair, hoodie, eyes and extras">
</details>

It can also use a VRM avatar: `look --vrm <file or name>`. For the voice, choose `af_heart`, `af_bella`, `af_nicole`, `am_michael`, `am_fenrir`, `am_puck`, `bf_emma`, `bm_george` or another English voice from [Kokoro's list](https://huggingface.co/hexgrad/Kokoro-82M/blob/main/VOICES.md).

## Leave comments on the video

```sh
node short.mjs review demo.mp4
```

Pause, click a spot or drag a box, and write what should change. When you press Send, your agent gets every comment with its time, its place in the picture and the script line it is about.

<img src="docs/review.webp" alt="The review page: a paused film with a box drawn around a line of code, and a list of comments beside it">

## How it works

```mermaid
flowchart LR
  S([Script]) --> E[Run commands<br>record the browser]
  S --> V[Speak the lines]
  E --> T[Timeline]
  V -- "time of every sound" --> T
  T --> D[Draw and encode<br>on the GPU]
  T --> M[Music and<br>sound effects]
  D --> F([Film])
  M --> F
```

| Part | How |
|---|---|
| **Voice** | [Kokoro 82M](https://huggingface.co/hexgrad/Kokoro-82M), on the CPU. It reports how long every sound lasts |
| **Lipsync** | Those times drive the mouth directly ([mouth.js](stage/mouth.js)), so M, B and P always close the lips |
| **Presenter** | Built in code with three.js ([avatar.js](stage/avatar.js)), no model files |
| **Proof** | [capture.mjs](src/capture.mjs) runs the commands and drives headless Chrome |
| **Music** | Composed in code ([music.mjs](src/music.mjs)). The chord changes when a test result shows, and it drops under the voice |
| **Sound effects** | [andrewframes](https://github.com/Bndrwe/andrewframes) |
| **Render** | Chrome draws each frame on the GPU and encodes H.264 as it goes |

On the PC it was built on (RTX 5090), a 17-second film usually takes 9 to 15 seconds to make, plus the time your own commands need.

## Privacy

- **It runs on your PC.** Setup downloads the voice and tools, and avatars are downloaded only if you ask for them. Nothing is uploaded.
- **One exception, and only if you ask:** `review --page` and `look --page` make a page for your agent to publish on claude.ai, so you can open it on another device.
- **Passwords and keys are hidden.** Anything that looks like one is blanked out. Still, watch a film before you share it.
- **Only your last 3 films stay on disk.** Their scripts are kept, so you can make an older one again. A film you copy, move or rename is left alone.

## Tests

```sh
npm test               # the rules, in seconds
npm run test:review    # uses the review page like a person would
npm run test:film      # makes real films and measures the lipsync in the finished file
```

## License

[MIT](LICENSE). The parts made by others keep their own licenses:

| Part | License |
|---|---|
| [andrewframes](https://github.com/Bndrwe/andrewframes), in `vendor/af` | Apache 2.0 |
| [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M), [phonemizer.js](https://github.com/xenova/phonemizer.js) | Apache 2.0 |
| [three.js](https://threejs.org), [three-vrm](https://github.com/pixiv/three-vrm) | MIT |
| [Open source avatars](https://github.com/ToxSam/open-source-avatars) | CC0 (only those are used) |
| Bricolage Grotesque, JetBrains Mono | OFL |
