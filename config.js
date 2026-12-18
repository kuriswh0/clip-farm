// Clip Farm settings. Edit this file, then reload the page.
window.CF_CONFIG = {
  // Your Twitch application's Client ID (public, not a secret).
  // Create one at https://dev.twitch.tv/console/apps/create
  // with the OAuth Redirect URL set to this site's address, e.g. https://yourname.github.io/clip-farm/
  clientId: 'scr1oyoypz3fnl1o55z5llt9fjo098',

  // Words that get a link or clip rejected when they appear in the chat
  // message, the clip title or the channel name. Whole words, any case.
  blockedWords: ['nsfw', 'porn', 'nude', 'nudes', 'onlyfans', 'hentai', 'xxx', 'gore', 'r34', '18+'],

  // Twitch clips are rejected when the channel that made them carries one of
  // these Twitch content classification labels.
  blockedTwitchLabels: ['SexualThemes', 'ViolentGraphic'],

  // Longest clip length accepted, in minutes (0 = no limit). Only checked
  // when the length is known before playing (Twitch clips).
  maxMinutes: 0,

  // Most clips one viewer can have waiting in the queue at once (0 = no limit).
  perViewerLimit: 3,

  // Developer test mode (lets you simulate chat from the browser console). Leave false.
  debug: false
};
