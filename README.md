# Writer for X

A Chrome extension that makes x.com write-only for 30 days. You get a post box, your drafts and your own posts. No timeline.

## Install

1. Click **Code → Download ZIP** and unzip it somewhere permanent.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the folder that contains `manifest.json`.
4. Open x.com. Day 1 starts then.

On a Mac, you can have it update itself instead of downloading a ZIP. Paste this into Terminal, then do steps 2 to 4 with the `writer-for-x` folder in your home folder. After that, refresh X to get the latest version.

```bash
curl -fsSL https://raw.githubusercontent.com/gabezia/x-write-only/main/mac-setup.sh | bash
```

To stop early, click the extension's icon and choose **End early**.

## What it does

- Uses X's own post box, moved and restyled. No API key, and it only posts when you click Post.
- If X's home page has no post box, uses X's post window instead, styled to look the same. The address then says `x.com/compose/post`.
- Saves text drafts in your browser. Images and video are not saved in drafts.
- Opens your messages from the sidebar.
- Lists your own posts once you open My profile and scroll.
- Deletes your posts through X's own menu. X asks you to confirm each one.
- Sends the timeline, Explore, search, notifications and other people's profiles back to the post box.
- Has six backdrops: a painting and five modern scenes that move slowly. Or use your own image. Motion is off if your computer is set to reduce motion.
- Plays quiet classical piano, one piece after another, if you click the note button at the bottom right. It's silent until you do.

Drafts, your list of posts and settings stay in Chrome's local storage. The extension has no server and no analytics.

## Change what's blocked

Edit the lists at the top of `routes.js`. To allow bookmarks, for example, move `bookmarks` from `WO_BLOCKED` to `WO_NATIVE`. To block messages, move `messages` the other way and add `chat` to `WO_BLOCKED_I`. The number of days and the headlines above the post box are there too.

## Limits

It works in desktop Chrome only, not the X mobile app. If X changes its page layout, the post box may stop loading until the extension is updated.

## Credits

The five modern backdrops are AI-generated images, animated in the browser.

The music is by Satie, Chopin, Tchaikovsky, Schumann and Bach, and is in the public domain. It was rendered from CC0 scores by the [Mutopia Project](https://www.mutopiaproject.org) with samples from the Salamander Grand Piano by Alexander Holm ([CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)), softened and with room sound added.

Not affiliated with X.
