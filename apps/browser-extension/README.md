# agentes.chat for Chromium

Work with your agents beside the page you are on. The panel is your direct conversation with them, the same one as in
the app. Ask about the page, have them do the work in it and watch each cursor, with several agents in one tab at once.
Critical actions wait for your yes, in the panel, the app or your phone, and you can take control back at any time.

## Install

Use a workspace running this version of the app and server. The server applies the database migration on
startup. For a development instance, see [Run it for development](../../CONTRIBUTING.md#run-it-for-development).
The browser needs to reach the app over HTTPS or on this computer via HTTP on `localhost` or `127.0.0.1`.

It connects to agentes.chat Cloud and to a server of your own alike.

1. In the app, open **Settings → Devices → Connect a device → Browser extension**. **Settings → agentes.chat apps**
   and the command menu (search for "extension") lead there too.
2. Check the agents allowed on this device. Your agents start with access on. Switch off any you don't want here. They
   act only on your own requests in your direct conversation.
   - In the desktop app, select **Continue in the browser**. A page of your server opens in your browser. You don't need
     to be signed in there.
   - In the browser itself, select **Connect**.
3. Without the extension, the page offers **Add to Chrome**. The extension's page in the
   [Chrome Web Store](https://chromewebstore.google.com/detail/agenteschat/kbpkamjgahkhjnilkigfbcejngjomeid)
   opens in a new tab. Chrome, Edge, Brave and the other Chromium browsers install it from the same page. Edge first
   asks you to allow extensions from other stores. Go back to the first tab, which goes on by itself.
4. The extension opens beside the page. Check the workspace and the address, and choose **Connect** there. The browser is
   ready as it connects.

You can also start from the extension: open it, say where you use agentes.chat (type your server's address if it is your
own) and it takes you to step 2.

The toolbar shortcut is **Ctrl+Shift+Y** (**Command+Shift+Y** on macOS) when the browser has it available.
Pin the icon for quicker access. With no side panel available, the extension tries to open a separate window.

To connect a browser on another computer, select **Use a code** in the app and paste the entire entry (your server's
address and a one-time code) into the extension, under **I have a code**. A code lasts five minutes and works once. Keep
it private. On your phone, the app makes the code, and **Copy extension link** sends the extension to your computer.
The code in **Open on another device** is a different one: it signs you in to your account.

After connecting from the desktop app, **Ask in the app** and **Manage access** open that app. Its page in the
browser also offers the same place there.

## Ask beside a page

1. Open the page and the panel. The page's chip on the message box says what goes with your words. Take it off to talk
   about something else. The **+** adds other open tabs, up to ten files or a picture of the page.
2. Write what you want and send. Sending with the chip on shares that tab with the agent, with no separate step. A
   message that doesn't get there stays in its place, with the reason and **Send again**. Beside a page of
   agentes.chat itself no tab is shared: what you see on it goes in words, and the agent answers from that.
3. Watch it in the page or go on with your work. The agent never brings a tab to the front. Write again to correct it,
   or select **Stop**.
4. An action that looks critical, such as paying, sharing with everyone or deleting for good, waits as a card in the
   conversation. The card says what it is about, down to the row it stands in, and shows an email or a command whole.
   Approve or refuse it in the panel, in the app or on your phone.
5. **Take over** on the page, or **Pause** in the panel, ends all sharing and cancels pending decisions.

The agents can also open sites on their own, within the sites their settings allow, so you can ask with no page at all.
If you limit the extension's site access in the browser, a site outside it asks in the extension and in the browser
first.

### Several agents at once

Choose more than one agent in the panel's header and send one request. Each does its part in the same tab, at the same
time, with its own cursor, and answers for that part. Clear roles in the agents' profiles divide the work best.

On a page with a piano they can play together. Each writes its bars, and the page plays them all in time. If it stays
silent, click on the page once: a browser waits for that before it lets a page sound.

### Shortcuts from the page

- **Select text** with the panel open to get **Answer**, **Ask** and **Make a task** beside it. The right-click menu has
  them at any time. An answer goes into the field you are writing in, for you to check and send.
- **Point at the page** in the **+** menu marks one element, so "this is wrong" shows which one.
- **The team already knows** lists up to three messages, tasks and files of your workspace about the page.
- **Watch this page** has the extension look at one element every 15 minutes, hour, 6 hours or day. The agent is called
  only when it changes. The browser needs to be open, and up to 20 watches run at once.

## Find the agent's tabs

When supported, the browser shows a colored group such as **Dev - agentes.chat** for each agent in each
window. This identifies tabs the agent can use, including between actions. The cursor shows where the
agent is working. The extension icon and its tooltip identify the agent on pinned tabs, in existing groups
and in browsers without tab groups.

Adding a tab to a group does not share it. Moving a shared tab out of a group does not revoke access.
Use **Take over** or **Pause** to end access. The page stays open.

Chromium can ask for [permission to manage tab groups](https://developer.chrome.com/docs/extensions/reference/permissions-list)
during installation or an update. Group names and colors follow the browser's own save and sync settings.

## What gets shared

- Only the owner can grant access. The workspace must allow that person to connect devices. The agent
  needs access to `personal_browser` through its browser scope or a specific grant. Its site rules still apply.
  A group conversation or another workspace member cannot use the owner's browser.
- The panel reads and writes only your own direct conversations with the agents you allowed on this browser. Removing
  an agent or the browser in **Settings → Devices** ends that at once.
- While the panel is open, the page's title and its address without what follows `?` or `#` go to your server to find
  what the team has about it. Nothing is stored, and never from a private window. The panel's settings turn it off.
- A shared tab allows reading, scrolling, filling fields, clicking, pressing keys, selecting options, focusing,
  navigating, capturing the visible area while the tab is in front and closing the tab. When the agent's own click takes the tab to
  another site its settings allow, the tab stays shared. When you go to another site, sharing ends. The usual
  agent approval settings and workspace restrictions still apply.
- The extension can read and change every site from installation, so the browser shows that access. It acts
  only on the tabs an agent opened or you shared. To keep it out of some sites, open the extension's details in
  the browser and choose **On specific sites** or **On click**. A site outside your choice then asks first. The
  browser keeps a site you allow there, and you can remove it in the same details.
- The extension checks for financial commitments, account access changes, irreversible loss and disclosure
  of private information. It inspects controls, links and forms locally. The model can flag a critical
  consequence even on a generic button. These checks cannot infer every site's behavior. Only share pages the
  agent may act on.
- A screenshot is only taken of a tab that is already in front, and can be sent without a separate preview. A visible
  private field, an embedded frame or a detected tab switch during capture blocks the image.
- The extension stores a device credential locally. Site sessions stay in the browser. Shared text, tool
  results and images can reach the workspace server and its configured model provider.
  Private-field checks are best effort. Keep sensitive pages unshared and handle passwords, verification
  codes, payment details and captchas yourself.
- Agents never act in agentes.chat itself, at any of its addresses. A message sent with its page's chip on carries the
  words you have in sight there, without the keys, codes and confidential messages it shows.
- The extension works on regular web pages in a normal profile. Browser settings, extension stores and private windows
  are excluded. Controls in embedded frames, closed shadow trees and sites that require a physical input event may need
  you to take over. See [ADR 0303](../../docs/adr/0303-personal-browser-devices.md),
  [ADR 0304](../../docs/adr/0304-browser-autonomy.md) and [ADR 0341](../../docs/adr/0341-the-conversation-beside-the-page.md).

## Build

Run these from the repository root with the project's Bun version.

```sh
bun install --frozen-lockfile
bun run --cwd apps/web build
```

Both the web build and `bun run dev` build the extension first. The app's server serves that ZIP at
`/downloads/agentes-chat-chromium.zip`, for a browser that loads this build instead of the Chrome Web Store's.
This address contains no pairing code. Devices links to the Chrome Web Store.

To rebuild just the extension, run `bun run --cwd apps/browser-extension build`. This refreshes the server's copy
and writes `apps/browser-extension/.data/agentes-chat-chromium.zip`. To try a build, open `chrome://extensions`
(`brave://extensions` in Brave, `edge://extensions` in Edge), turn on **Developer mode**, select **Load unpacked**
and choose `apps/browser-extension/dist/` or the folder you extracted the ZIP into.

## Release

Run the **Browser extension** workflow in GitHub Actions on `main` (`.github/workflows/browser-extension.yml`).
It raises the version in `public/manifest.json` and `package.json` and tags `browser-extension-v<version>`. It
then publishes the ZIP and its checksum in a GitHub Release and submits the same ZIP to the Chrome Web Store
for review. Choose `none` to only build the ZIP as a run artifact. The Chrome Web Store step needs the setup
described at the top of the workflow. Until that setup is in place, the step only shows a warning.

## Run the end-to-end check

Use Linux, a separate X11 display, `xvfb-run`, `xdotool`, `scrot` and a Chromium binary that permits loading
unpacked extensions at startup. Build the web app as above. The test answers the browser's own permission
dialog with keyboard input and changes the extension's site access, so keep it off your working display.

```sh
bun run --cwd apps/browser-extension typecheck:e2e
CHROME_BIN=/path/to/chrome LANG=pt_BR.UTF-8 LANGUAGE=pt_BR:pt \
  EXTENSION_SHOTS=/tmp/agentes-browser-shots \
  xvfb-run -a -s '-screen 0 1440x970x24 -nolisten tcp' bun run --cwd apps/browser-extension e2e
```

The test unpacks the local ZIP into a temporary folder, loads it on launch and checks the real Devices dialog's
link to the Chrome Web Store before and during pairing. It runs the app, server, a local test
site and PGlite with a deterministic model. The model uses the live tab handles and control references
returned through the tool gateway. It starts with no shared tabs, opens two pages from the conversation,
checks their native group and confirms the edit on the requested page only, all with no site question. It also
checks a click to another site, pinned tabs, personal groups, moving an unshared tab into a group, background
actions, decision counts, delayed responses, the device request limit, denial, stale forms, interrupted capture,
takeover and sites limited in the browser's settings.
No API key is required. Set `EXTENSION_DARK=1` for dark mode, `EXTENSION_MANUAL=1` for the code path,
`EXTENSION_TEST_PORT` to change the default loopback port of 49783 or `EXTENSION_SIZE=1920x1080` for a display of
that size. Omit `EXTENSION_SHOTS` to skip captures.
Manual-pairing screenshots can contain a one-time code and should stay private.
