# agent-shorts: the rarer things

SKILL.md covers a normal video. Read only the part you need.

## More visuals

| Line | Shows |
|---|---|
| `[run! cmd]` | a command that must fail: the bug on the old code, in a copy from `git worktree add ../old HEAD` plus your new test. Never stash |
| `[diff file @ HEAD~1]` | everything since that commit, uncommitted work too |
| `[diff old.js new.js]` | two files compared |
| `[clip x.mp4 2-6]` | seconds 2 to 6 of a video |
| `[slide 01.png]` then `[focus 5 50 40 30]` | a deck: the slide is large, the presenter small beside it. `focus` lights a part (left top width height, in % of the slide), `[focus all]` lights all of it. One to three short lines per slide, true to what it says |

`scroll Text` in `[web]` scrolls to those words. A card holds up to 6 points.

## Settings

First lines of the script. The options `--size`, `--tempo` and `--music` win over them.

- `size: 16:9` (default, except at a fast tempo), `9:16`, or `both`: one run, `out-16x9.mp4` and `out-9x16.mp4`, listed in `videos`
- `server: cmd`: started for `[web]`, stopped after
- `music: off`: music is on by default, made in code, quiet under the voice
- `voice: am_michael`, `speed: 1.1`, `look: seed 7`
- `tempo:` changes voice, pauses, captions, camera, gestures and music. Use the user's saved tempo (`look` prints it) unless they ask for another, and write to match:

| `tempo:` | For | Write |
|---|---|---|
| `slow` | details, learning, big changes | 8 to 16 lines, 45 to 90 seconds. Say why it broke, how the fix works and what each check proves. One `[diff]` or `[code]` per idea |
| `balanced` | most videos (the default) | 4 to 8 lines |
| `fast` | TikTok, Shorts, Reels. 9:16 unless you set `size:` | 5 to 8 lines of 2 to 7 words, 12 to 25 seconds. The first line is the hook: the most surprising fact ("Your cart was robbing you."). A new `[visual]` every line or two. End on the question. Casual, but still true |

## Let the user comment on the video

They pause, click a spot or drag a box, type, and press Send. Offer it with any video you expect opinions on.

- **On this PC** (nothing is uploaded): run `node short.mjs review out.mp4` **in the background** and tell them the page is open. It ends when they press Send, which wakes you.
- **On another device, or when they ask for a link:** `node short.mjs review out.mp4 --page <new folder in your scratch space>`, then publish the `files` it prints with the artifacts tool `publish_files` (title "Review the video", icon "video"), and declare the printed `capabilities`. The page is private to them, but the video goes to claude.ai, so look at it first when the project is sensitive. Their notes arrive as a comment that wakes this chat. For the next version, run the same command and publish to the same `slug` with `mode: "replace"`: their open page updates itself.

Name all sizes of one film in the same command. Each note has `at` (time), `where` (what they pointed at, then left and top in %, or two corners), `line` and `saying` (the script line then), and `showing`. `script` is a copy of that film's script and `cwd` its folder. Look at `pictures` (their marks on the real frames) when the words leave doubt; for a link, take the frame with `ffmpeg -ss <at> -i out.mp4 -frames:v 1 f.png`. `overall` lists the comments about the whole video. `approved: true` means no changes. Pass on any `warning`.

Then do every note: change the script, the look or the project itself, whichever the note is about, film again, and check that moment in the new video. Answer with what you did for each note, and open the review again on the new video. Ask only when a note can mean two different things.

## An older video
Its script is kept as `~/.agent-shorts/cache/review-script-*.md`: search there for its title or words, and film it again from the same project. Diffs and commands then show the project as it is now.

## The presenter

- `node short.mjs look --edit` opens a page where the user designs it.
- As a link: run `look --page <new folder>` and publish its `files` and `capabilities` like the review page (title "Design your presenter"). The look comes back as a comment holding JSON: show them a picture or a short film of it (`look: seed 7` in a script saves nothing), and apply it with `look --set '<that JSON>'`. If the message says the page's code wrote it, ask them to confirm in the chat before you save it.
- `look --seed 7`, `look --set '{"hair":"buns","glasses":true}'` or `look --vrm Name` change it directly and return a picture. `look --set '{"music":false}'` turns music off for every video until it is set to true, and `{"tempo":"fast"}` makes that tempo the default.
- A project can have its own: add `--project` to any `look` command that changes it. It is saved in that project's `.claude/agent-shorts.json`, and every video made there (worktrees too) uses it without a `look:` line. From another folder, pass `--cwd <the project>`. In such a project, plain `look` commands change that presenter, not the usual one.
