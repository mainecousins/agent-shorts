# agent-shorts

Your coding agent tells you what it changed in a short video. A 3D presenter talks you through the real diff, the real test run and a real browser check.

```sh
node short.mjs demo.md
```

The agent writes a script of a few lines ([format](SKILL.md), [everything else](REFERENCE.md)). The tool runs the commands, records the browser, speaks the lines, animates the presenter and edits it all together. If a test or check fails, no video is made.

## Set up

Needs [Node 20+](https://nodejs.org), [ffmpeg 5.1+](https://ffmpeg.org) and Chrome or Edge.

```sh
git clone https://github.com/mainecousins/agent-shorts && cd agent-shorts
node short.mjs setup      # about 200 MB into ~/.agent-shorts, once
node short.mjs look --edit   # design your presenter
node short.mjs look --project --seed 7   # a presenter for this project only
node short.mjs look --page dir # the same editor as a folder to publish as a private claude.ai page
node short.mjs demo.md --size both    # 16:9, 9:16, or both from one run
node short.mjs demo.md --tempo fast   # slow and detailed, balanced, or fast like TikTok and Shorts
node short.mjs review out.mp4        # pause, point and comment; your notes go to your agent
node short.mjs install    # let Claude Code use it in every project
```

## How it works

| Part | How |
|---|---|
| Voice | [Kokoro 82M](https://huggingface.co/hexgrad/Kokoro-82M) on the CPU. It reports how long every sound lasts |
| Lipsync | Those sounds drive the mouth directly ([mouth.js](stage/mouth.js)). M, B and P always close fully |
| Music | Composed in code for each film ([music.mjs](src/music.mjs)). New scenes land on the beat, the chord changes the moment a test result shows, and it drops under the voice. `--music off` leaves it out |
| Tempo | One script, three edits. [timeline.mjs](src/timeline.mjs) sets the pauses, [pop.js](stage/pop.js) draws the fast look: big captions, zooms, reactions. Nothing flashes |
| Presenter | Built in code with three.js ([avatar.js](stage/avatar.js)), or any VRM avatar |
| Proof | [capture.mjs](src/capture.mjs) runs commands and drives headless Chrome |
| Review | [review.js](stage/review.js) is one page, served from this PC or published as a private claude.ai page. [notes.js](stage/notes.js) works out what each note points at |
| Edit | [andrewframes](https://github.com/Bndrwe/andrewframes) makes the sound effects. The stage draws titles, captions and stamps in its style |
| Render | Chrome draws every frame on the GPU and encodes H.264 as it goes |

Only your last 3 videos stay on disk; the scripts stay, so an older one can be made again. A video you copy, move or rename is left alone.

Nothing is uploaded, unless you ask for a review link to open on another device: that puts the video on a claude.ai page only you can see. The only downloads are the setup files and avatars you ask for. Things that look like passwords or keys are blanked out before they are drawn, but check a video before you share it.

Voices: `af_heart`, `af_bella`, `af_nicole`, `am_michael`, `am_fenrir`, `am_puck`, `bf_emma`, `bm_george` and the rest of [Kokoro's list](https://huggingface.co/hexgrad/Kokoro-82M/blob/main/VOICES.md) (English only).

## Test

```sh
npm test            # rules
npm run test:review # uses the review page like a person
npm run test:film   # makes real films and measures lipsync in the finished file
```

## License

[MIT](LICENSE). The parts made by others, listed below, keep their own licenses.

## Credits

[andrewframes](https://github.com/Bndrwe/andrewframes) (Apache 2.0, in `vendor/af`), Kokoro (Apache 2.0), [three.js](https://threejs.org) and [three-vrm](https://github.com/pixiv/three-vrm) (MIT), [phonemizer.js](https://github.com/xenova/phonemizer.js) (Apache 2.0), [open source avatars](https://github.com/ToxSam/open-source-avatars) (only CC0 ones are used), Bricolage Grotesque and JetBrains Mono (OFL).
