# Privacy Policy — いろいろMDコピー (Review For MD)

**Last Updated: December 26, 2026**

## Overview

いろいろMDコピー (Review For MD, the "Extension") is a Chrome extension that helps users with the following:

- Extract pull request titles, descriptions, and review comments from GitHub, Azure DevOps (including custom domains), and AWS CodeCommit, and either download them as Markdown files or copy them to the clipboard.
- Download meeting transcripts (VTT subtitle files) from SharePoint Stream (Teams meeting recording) pages.
- Extract chat/channel message history (sender, timestamp, body, reactions, attachments) from Microsoft Teams (teams.microsoft.com / teams.live.com / teams.cloud.microsoft) and download it as a Markdown file.

This Extension is designed with maximum respect for user privacy.

## Information We Collect

**This Extension handles personal information only when you use the contact form yourself. Nothing is sent externally until you perform a send action; a draft of what you type is kept temporarily on your device (see "Data Storage").**

Specifically:

- Personal data (name, email, etc.) is received only when you type it into the contact form and submit it; it is never collected any other way
- No cookies or tracking technologies are used
- Data is sent to an external server only when you submit the contact form (the sole destination is Kagayoi Support; see "Contact form" below)
- No analytics tools or advertising SDKs are included
- No browsing history is accessed

## Permissions Used

This Extension uses the following browser permissions:

### activeTab

Used to read page content (PR title, body, review comments) from the currently active tab when the user clicks the extension button. Tab content is never accessed without user action.

### scripting

Used primarily to dynamically inject content scripts into pages that are not statically registered (such as custom-domain Azure DevOps, or AWS CodeCommit reached via in-console navigation) when the user has explicitly granted permission. All actions are initiated from the toolbar popup.

### webNavigation

Used to detect page navigation in SPAs (Single Page Applications) in order to re-display the per-row download buttons on PR list pages and to re-initialize the content script at the appropriate time.

### clipboardWrite

Used by the "Copy" action in the popup or in the Teams collection panel to write the formatted Markdown / VTT text to the user's clipboard. Clipboard writes occur only when the user clicks a button; the clipboard is never read.

### storage

Used to save the display language chosen in the popup (one of 9 languages) and its display dictionary in the browser (chrome.storage.local). The data stays on the device and is never sent externally. The content of PRs or chats that you download or copy is not stored. A draft of an unsent contact form is kept temporarily in chrome.storage.session (see "Data Storage").

### host_permissions

Content scripts only operate on the following domains:

- `https://github.com/*`
- `https://*.github.com/*` (GitHub Enterprise support)
- `https://dev.azure.com/*`
- `https://*.visualstudio.com/*`
- `https://console.aws.amazon.com/*` / `https://*.console.aws.amazon.com/*` (to read CodeCommit PR review content from the AWS Management Console)
- `https://*.sharepoint.com/*` (to fetch VTT transcripts from Teams meeting recording pages)
- `https://teams.microsoft.com/*` / `https://*.teams.microsoft.com/*`
- `https://teams.live.com/*` / `https://*.teams.live.com/*`
- `https://teams.cloud.microsoft/*` / `https://*.teams.cloud.microsoft/*` (to fetch Microsoft Teams chat history)
- `https://support.kagayoi.com/*` (to verify the contact email, submit inquiries, and receive the submission result; no request is made unless you submit the form)

For custom domains (such as self-hosted Azure DevOps instances), `optional_host_permissions` is used. The Extension only operates on an origin if the user has explicitly clicked "Allow this site" for that origin. It does not operate on any domain the user has not explicitly approved.

## Data Processing

Data accessed by this Extension (PR titles, body, review comments, SharePoint Stream VTT transcripts, and Microsoft Teams chat messages) is processed exclusively as follows:

- Converted/formatted to Markdown or VTT format in browser memory
- In response to an explicit user action (button click), one of the following is performed:
  - Copied to the clipboard ("Copy as MD" / "Copy VTT" button)
  - Downloaded as a `.md` / `.vtt` file ("Download as MD" / "Download as VTT" button)
- Discarded from memory after processing
- PR content, transcripts, and chat messages are never transmitted to any external server

## Data Storage

The Extension does not persist PR content, transcripts, or chat messages taken from pages:

- PR content, transcripts, and chat messages are not saved to localStorage
- That content is not saved to IndexedDB or chrome.storage either (chrome.storage.local holds only the display language chosen in the popup and its display dictionary, and chrome.storage.session holds only the contact form draft)
- No external server storage (only what you submit through the contact form is stored by Kagayoi Support so it can be answered)

As an exception, the contact authentication session (the access token, email address, and expiry returned by Kagayoi Support) is saved in the extension's `localStorage`, but only if you use the contact form. It stops working once it expires or the extension is removed, and the verification code itself is never stored.

While you fill in the contact form, a draft (name, email address, category, subject, message, the email address being verified or already verified, the time the verification code was requested, and an identifier that prevents duplicate submission) is kept temporarily in the extension's `chrome.storage.session` so you can resume after closing it. The draft does not include the verification code or access token, is not synchronized to other devices, and is not sent anywhere until you perform a send action. It is removed when the inquiry is sent successfully, when you clear all input, when a verified session of another account is detected, when the browser closes, or when the extension is reloaded or updated.

However, when the user clicks the "Download as MD" or "Download as VTT" button, the browser's native download mechanism saves a `.md` / `.vtt` file to the user's own Downloads folder. This is an explicit user-initiated save, and the Extension does not access the file after it is saved.

## Contact form

Only when you press "Contact support" in the settings popup and submit the form does the extension send the following to Kagayoi Support (`https://support.kagayoi.com`). No such request happens unless you press the button.

- The email address, optional name, inquiry category, subject, and message you entered
- Product ID, extension version, and locale
- Browser type and version, OS type and version, and CPU architecture (used to investigate issues and respond to inquiries; on Firefox, only if you allow it)

On first use, the six-digit code delivered by email is sent to Kagayoi Support to verify you. After verification, Kagayoi Support stores the inquiry and replies so that you and support staff can access them. PR content, transcripts, chat messages, and the content of pages you browse are never sent.

## Third-Party Sharing

This Extension does not share data taken from pages with any third party. What you submit through the contact form is handled solely by the developer's (Kagayoi) support desk in order to reply to you.

## Children's Privacy

This Extension is available for all ages. Unless you submit the contact form, it collects no personal information from any user.

## Open Source

The source code of this Extension is publicly available for anyone to verify its privacy practices.

Repository: [https://github.com/1llum1n4t1s/ReviewForMD](https://github.com/1llum1n4t1s/ReviewForMD)

## Changes to This Policy

If this privacy policy is updated, the "Last Updated" date on this page will be revised. Significant changes will be communicated through extension update notes.

## Contact

For questions about this privacy policy, please contact:

- GitHub: [https://github.com/1llum1n4t1s](https://github.com/1llum1n4t1s)
- Issues: [https://github.com/1llum1n4t1s/ReviewForMD/issues](https://github.com/1llum1n4t1s/ReviewForMD/issues)
