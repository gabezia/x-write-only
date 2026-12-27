# Writer for X

A Chrome extension that makes x.com write-only for 30 days. You get a post box, your drafts, your own posts and your messages. No timeline.

## Install

1. Click **Code → Download ZIP** and unzip it somewhere permanent.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the folder that contains `manifest.json`.
4. Open x.com. Day 1 starts then.

To stop early, click the extension's icon and choose **End early**.

## What it does

- Uses X's own post box, moved and restyled. No API key, and it only posts when you click Post.
- Saves text drafts in your browser. Images and video are not saved in drafts.
- Lists your own posts once you open My profile and scroll.
- Deletes your posts through X's own menu. X asks you to confirm each one.
- Opens your DMs from Messages in the sidebar.
- Sends the timeline, Explore, search, notifications and other people's profiles back to the post box.
- Lets you use your own backdrop, with a button to go back to the default.

Drafts, your list of posts and settings stay in Chrome's local storage. The extension has no server and no analytics.

## Change what's blocked

Edit the lists at the top of `routes.js`. To allow bookmarks, for example, move `bookmarks` from `WO_BLOCKED` to `WO_NATIVE`. The number of days and the headlines above the post box are there too.

## Limits

It works in desktop Chrome only, not the X mobile app. If X changes its page layout, the post box may stop loading until the extension is updated.

Not affiliated with X.
