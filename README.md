# Clip Farm

A clip queue for react streams. Viewers post links in your Twitch chat; Clip Farm collects YouTube videos, YouTube Shorts, Twitch clips, TikToks and Instagram Reels into a queue you play at your own pace.

## Setup (once)

1. Go to <https://dev.twitch.tv/console/apps/create> and register an app:
   - **OAuth Redirect URL:** the address the site is served from, with the trailing slash, e.g. `https://yourname.github.io/clip-farm/`
   - **Category:** Other
   - **Client type:** Public
2. Copy the app's **Client ID** into `config.js` (`clientId: '...'`). It's public by design, so committing it is fine.
3. Serve the files over HTTPS (GitHub Pages works as is: Settings → Pages → Deploy from branch `main`, folder `/`).

The site is plain static files: no build step and no server code.

## Use

1. **Log in with Twitch.** Twitch asks to let Clip Farm read chat (`chat:read`). Your username comes with the login.
2. Type a channel (yours is filled in) and press **Join**.
3. Press **Open queue**. Links posted in chat from now on are checked and queued.
4. Press ▶ or click a clip to start.

## Privacy

- Nothing is written to disk or saved between visits, except your light/dark choice in your own browser.
- Your Twitch login token stays in memory in this tab and is only sent to Twitch. Reloading the page or pressing **Log out** forgets it (Log out also revokes it with Twitch).
- **Leave** clears the queue, history, activity, block list and added moderators.
- The site's host only serves the files; logins, chat and queues never pass through it.
- Clip Farm itself only talks to Twitch. To show a clip, your browser loads that platform's own player and preview (YouTube, TikTok or Instagram), the same as opening the link. YouTube and TikTok titles come from those platforms' public oEmbed pages.

## Safety filter

There is no automatic visual content scanner, because that would mean sending clips to an outside service. Instead, Clip Farm:

- accepts only the five supported sites; every other link is dropped;
- drops links when the chat message, title or channel contains a word from `blockedWords` in `config.js`;
- drops Twitch clips from channels Twitch labels with `blockedTwitchLabels` (sexual themes, graphic violence by default);
- skips YouTube videos that are age-restricted or not allowed to be embedded;
- limits how many clips one viewer can have waiting (`perViewerLimit`);
- lets you, your channel's mods and accounts you trust remove clips and block viewers, from the queue or with chat commands.

Every decision is listed in the **Activity** tab.

## Chat commands (mods and trusted accounts)

| Command | Does |
|---|---|
| `!cf skip` | Skips the current clip |
| `!cf remove 3` | Removes clip 3 |
| `!cf block name` | Removes that viewer's clips and ignores their links |

## What the controls can do per platform

| | Play / pause / stop / seek | Speed | Volume | Captions |
|---|---|---|---|---|
| YouTube, Shorts | yes | yes | yes | CC button (off by default) |
| TikTok | yes, once TikTok's player connects | no | mute only | no |
| Twitch clips | use the clip player's own controls; moves on when the clip ends | no | no | no |
| Instagram Reels | use the reel player's own controls; press Next when done | no | no | no |

Twitch and Instagram don't offer a way for another page to control their players. Video quality is chosen by each platform's player from the connection and player size; none of them let another page pick it.
