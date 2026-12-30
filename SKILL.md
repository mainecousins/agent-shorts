---
name: agent-shorts
description: Send the user a short narrated video of what you changed, with the real diff, test run and browser. Use after finishing a change the user can see or test, or when they ask for a video summary.
---

```sh
node short.mjs - <scratch folder>/out.mp4 --quiet --cwd <project> <<'EOF'
# Cart totals fixed
Your cart was adding up wrong.
[diff src/cart.js]
It ignored quantity. Now it counts.
[run npm test]
All {passed} tests pass.
[web localhost:3000/cart | type Code = SAVE10 | click Apply | see Total: $40.50]
Here it is in a real browser.
[me]
Want me to commit this?
EOF
```

**Write it like you'd say it:** 4 to 8 lines, 20 to 40 seconds, everyday words, one idea each: what was wrong, what changed, proof. Say only what is on screen. Numbers come from the last run: `{passed}` `{failed}` `{total}` `{seconds}`, never typed.

Each `[...]` shows until the next:
- `[diff file]` uncommitted. `[diff file @ abc~1..abc]` one commit. `[diff]` the file edited last; the result names it
- `[code file:12-30]`
- `[run cmd]` runs now, must exit 0
- `[web url-or-file | step | step]` steps: `click Name`, `type Field = text`, `select Field = option`, `press Enter`, `hover Name`, `scroll 400`, `goto /path`, `wait 1`, `see Text`, `not Text`. Name = visible label or CSS. `[then step | step]` carries on in that page
- `[image a.png]` `[compare before.png after.png]` `[card Title: | point | point]`
- `[me]` presenter only

A first line `server: npm run dev` runs a server for `[web]`. `--size 9:16` for phones.

It prints one JSON line. `ok: true`: send `video` (SendUserFile, `display: "render"`) with one line of text and any `warnings`. The tool has checked the commands, page steps, length, frame count and sound, so don't look at frames. Only when a visual is new to you or something seems off, add `--sheet` and look at that one .jpg. `ok: false`: no video was made and `error` says why. Fix the work, not the script. Only the user's last 3 videos stay on disk. If one must stay, such as a file for their website, copy it to where it belongs.

Read REFERENCE.md beside this file only for: showing a failing run (`[run! cmd]`), video clips, slide decks, slow or TikTok tempo, music, voice, both sizes at once, the user commenting on the video, changing the presenter.
