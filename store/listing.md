## Chrome Web Store submission: Copy Kit for Cornerstone

Everything the Chrome Web Store Developer Dashboard asks for, in the order of its tabs. Copy each field into the dashboard as it is. Text inside code blocks is ready to paste; the store shows descriptions as plain text, so they use no Markdown.

The extension does ten things with one purpose, helping Cornerstone administrators copy and document what they manage:

- **Reports:** export, import and document Reporting 2.0 report settings.
- **Custom emails:** export (with a preview and a review document) and import the custom emails of ILT sessions, curricula, materials, online training and admin emails.
- **Learning assignments:** import an assignment from a file as a draft, and export the full configuration of Learning Assignment Tool assignments, one or many, with the criteria of the groups they use, as a readable document, JSON or an Excel summary.
- **Groups:** export one or many groups, import groups from a file as unpublished drafts, compare two exports, and show which assignments use a group.
- **Security roles:** export one or many security roles (general details, permissions, constraints, dynamic assignment and optional users) to HTML, JSON or Excel, and import roles from JSON to create new roles or update existing ones.
- **Playlists:** export one or many learner playlists, with their items, comments and cover images, and import them as new playlists.
- **Curricula:** export curricula as an admin document, a short outline, a titles-only list, a learner guide, an Excel summary or JSON.
- **Tests:** export Test Engine questions, answer choices and correct answers.
- **Video links:** show the direct link and caption files of an uploaded video on the Video Admin page.

A settings page (the toolbar icon, or Extension options) switches each tool on or off.

### Before you submit

- **Approval.** The listing is published under a developer account and names a publisher. Check with your manager (and, if needed, Legal or IT) that you may publish it, and under whose name.
- **Developer account.** Register at [https://chrome.google.com/webstore/devconsole](https://chrome.google.com/webstore/devconsole). It costs a one-time US$5 fee and needs 2-step verification on the Google account. Pay the fee yourself in the dashboard.
- **Trader status.** The dashboard asks whether you publish as a trader (a business) under EU law. A free tool shared by an employee is usually "non-trader", but follow your company's guidance.
- **Privacy policy URL.** Hosted on GitHub: [https://github.com/willswordsatwork/cornerstone-userscripts/blob/main/store/PRIVACY.md](https://github.com/willswordsatwork/cornerstone-userscripts/blob/main/store/PRIVACY.md) (the contact line points to the Issues page). The policy was updated for group import (effective 12 December 2026). Push it before you submit.
- **Support contact.** The GitHub Issues page: [https://github.com/willswordsatwork/cornerstone-userscripts/issues](https://github.com/willswordsatwork/cornerstone-userscripts/issues)
- **Summary.** The summary below now mentions playlists and curricula. manifest.json (version 3.1.0) already has it; the store takes the summary from there.
- **Promo tiles.** The small and marquee tiles in [images/](images/) show the name "Copy Kit for Cornerstone".
- **Screenshots.** Five, covering reports and emails, plus one that shows where the buttons appear. The store takes at most five, so learning assignments, groups, playlists and curricula have no screenshot of their own; the description covers them. Add security roles to the list of features covered by the description rather than dedicated screenshots.

### Package

Upload the zip that package-extension.ps1 builds, dist/csod-report-settings-extension-\<version\>.zip (the version is in manifest.json). Build it again whenever a script changes, and raise "version" in manifest.json first. The store rejects an upload whose version is not higher than the last one.

### Store listing tab

#### Title

Taken from manifest.json (24 of 75 characters):

```
Copy Kit for Cornerstone
```

#### Summary

Taken from manifest.json ("description"), at most 132 characters. It was not part of the rejection, so it doesn't need to change for this resubmission, and changing it means uploading a new package.

#### Description

Rewritten after the rejection for keyword spam (violation reference Yellow Argon). It describes what each tool does in plain sentences and no longer lists file formats or other products' names, which the review flagged. Format details are on the GitHub homepage instead. About 2,900 characters.

```
Copy Kit helps Cornerstone OnDemand administrators copy, back up and document the settings they manage. Its buttons appear on the Cornerstone pages you already use, and each tool can be switched on or off from the toolbar icon.

What you can do

Reports: Save a Reporting 2.0 report's full setup to a file, then use that file to recreate the report on another portal or update a report you have open. Calculated fields are matched or recreated for you, and you choose exactly which parts to bring across. You can also write step-by-step instructions that another administrator can follow to build the report by hand.

Custom emails: Save the custom emails of a session, curriculum, course or admin email, preview them, and add them to another item. Emails that already exist are skipped, so nothing is duplicated. The preview can also produce a review document for a colleague to mark up.

Learning assignments: Document one or many assignments, including their training, schedule, options and the groups they target. Import an assignment from a file as a draft that you review before submitting.

Groups: Document groups with their criteria and hand-picked members, copy groups to another portal as unpublished drafts, compare two exports to see what changed, and find which assignments use a group.

Security roles: Document roles with their permissions, constraints and assignment rules, and create or update roles from a file. A dry run shows what would change first.

Playlists: Copy learner playlists, with their items, comments and cover images, to another portal.

Curricula: Document a curriculum's full structure as an admin reference, a short outline or a learner guide.

Tests: Save Test Engine questions, answer choices and correct answers to a file for review, or to rebuild the test in an e-learning authoring tool.

Video links: See the direct link to an uploaded video, and its caption files, on the Video Admin page.

Exports are saved as readable documents, spreadsheets or data files. The data files are what the import tools read.

Safe by design

Most tools only read. Import tools show you what they will do and let you choose before anything is saved. Imported groups and assignments are saved as drafts and are never published for you. Copy Kit uses your existing Cornerstone sign-in and the same requests Cornerstone's own pages make, so it can only see and change what your account already can.

Privacy

Copy Kit runs only on Cornerstone portals (csod.com). Files are saved to your own computer. Nothing is sent to the developer or anyone else, and there is no analytics or tracking.

Requirements

A Cornerstone portal, the Cornerstone permissions each tool needs, and Chrome 111 or later. Detailed instructions and known limits are on the project's homepage.

Copy Kit is an independent tool. It is not affiliated with, endorsed by or supported by Cornerstone OnDemand, Inc. Cornerstone is a trademark of its owner.
```

#### Category

**Productivity → Workflow & Planning**. If that is not offered, use **Productivity → Tools**.

#### Language

English (United States).

#### Graphic assets

All are in [images/](images/):

| Dashboard field | File | Size |
|---|---|---|
| Store icon | store-icon-128.png | 128 × 128, artwork in the middle 96 × 96 |
| Screenshot 1 | screenshot-1-recipe.png | 1280 × 800 |
| Screenshot 2 | screenshot-2-import.png | 1280 × 800 |
| Screenshot 3 | screenshot-3-choose-items.png | 1280 × 800 |
| Screenshot 4 | screenshot-4-emails.png | 1280 × 800 |
| Screenshot 5 | screenshot-5-where.png | 1280 × 800 |
| Small promo tile | promo-small-440x280.png | 440 × 280 |
| Marquee promo tile (optional) | promo-marquee-1400x560.png | 1400 × 560 |

The screenshots show the extension's real dialogs and buttons on fictional data over placeholder pages: a report called "Compliance Training Status" and a session called "Forklift Safety Refresher", both from "yourportal.csod.com". They hold no real people, reports or company data.

- Screenshots 1 to 3 show the report features, and screenshot 4 the email import.
- Screenshot 5, "Where to find the buttons", shows the three places the buttons appear (bottom left in Reporting 2.0, above the email options on an email list, above the form on an open email), each outlined in yellow. The store shows screenshots in upload order. Upload it first if you would rather new users see it before anything else.
- The store takes at most five screenshots, so this set is complete. Leave the global promo video field empty.

#### Additional fields

- **Official URL:** leave as "None" unless you verify a website in Google Search Console.
- **Homepage URL:** [https://github.com/willswordsatwork/cornerstone-userscripts](https://github.com/willswordsatwork/cornerstone-userscripts)
- **Support URL:** [https://github.com/willswordsatwork/cornerstone-userscripts/issues](https://github.com/willswordsatwork/cornerstone-userscripts/issues)
- **Mature content:** No.

### Privacy practices tab

#### Single purpose

```
Copy and document Cornerstone settings through files: export the settings of Reporting 2.0 reports, custom emails, learning assignments, groups and learner playlists, and the structure of curricula, to files; import reports, emails, groups (as unpublished drafts) and playlists from those files; write readable instructions for rebuilding a report; compare two exports; show which assignments use a group; export Test Engine questions and answers; import a learning assignment as a draft; and show the direct file link of an uploaded video.
```

#### Permission justification

**storage:**

```
Keeps the user's choice of which tools are switched on (chrome.storage.sync). Nothing else is stored there.
```

**scripting:**

```
Registers the content scripts the user has switched on, and unregisters the ones switched off, so a tool that is off is not loaded at all. Only the scripts in the package are registered, and only on the host permissions below.
```

**Host permissions (https://\*.csod.com/Analytics/ReportBuilder/\*, https://\*.csod.com/LMS/\*, https://\*.csod.com/Email/\*, https://\*.csod.com/phnx/driver.aspx\*, https://\*.csod.com/ui/lms-learner-playlist/\*, https://\*.csod.com/ui/acl-admin-ui/\*):**

```
Each Cornerstone customer has its own csod.com subdomain, so each match uses a wildcard subdomain but is limited to the pages a tool works on. Analytics/ReportBuilder: report export and import. LMS and Email: custom emails, curricula and video links. These scripts do nothing unless their editor or page is open. phnx/driver.aspx: learning assignments. ui/acl-admin-ui: groups. ui/lms-learner-playlist: playlists. Security (both capitalizations): security roles. Evaluations/Tests and reports/TestQuestionsAnswers.aspx: read-only test export. The scripts run in the page to use the signed-in user's own session and the same requests Cornerstone's pages make. They only read, except when the user starts an import, and files are saved locally. Nothing is sent to the developer or any other party.
```

#### Remote code

Select **No, I am not using remote code**. Justification, if asked:

```
All JavaScript is included in the package. The extension requests data from the user's own Cornerstone portal (report definitions, lookup lists, email forms, Learning Assignment Tool pages, group pages, Groups API responses, playlists, curriculum structures and catalog search results) but never downloads or runs code.
```

#### Data usage

The dashboard asks which kinds of user data the extension collects. The extension sends nothing to the developer, but it does handle these kinds of data on the user's behalf. Declaring them is the safer choice under the store's User Data policy:

- **Personally identifiable information.** Email exports include the names of people in an email's recipients or Cc, as Cornerstone shows them. Assignment and group exports include the names of the people who created and changed an assignment, group owners and creators, any users named in its user criteria or its groups' criteria (with the username and manager Cornerstone shows), and the people manually added to or excluded from a group (name, user ID, user name, manager, status). They are saved only to the user's own file. When the user imports a group, the user IDs of its owner and of the people added or excluded by hand are sent to the same Cornerstone portal to create the draft, after each person is looked up there by user name or name. Learners assigned the training and members who belong to a group through its criteria are not exported. Playlist exports hold the user's own comments on each item; they leave out followers' names and the user's transcript status. Curriculum exports hold no people's names.
- **Authentication information.** It uses the Cornerstone session the page already holds (the Reporting 2.0 token, the Groups API token the group pages hold, the token the playlist pages hold, and the portal's sign-in cookie for email and curriculum pages), only for requests to that same Cornerstone portal and its Cornerstone API host. The curriculum editor holds no token, so the curriculum export reads one from a learner page of the same portal and keeps it only in the open page.
- **Website content.** It reads report definitions, lookup lists, email settings, learning assignment settings, group settings and criteria, playlists (with their cover images) and curriculum structures from Cornerstone, and saves them to files on the user's computer. On the Video Admin page it shows the video file links already in the page.
- Every other category (health, financial, personal communications, location, web history, user activity): not collected.

Tick all three certifications:

- I do not sell or transfer user data to third parties, outside of the approved use cases.
- I do not use or transfer user data for purposes that are unrelated to my item's single purpose.
- I do not use or transfer user data to determine creditworthiness or for lending purposes.

**Privacy policy URL:** [https://github.com/willswordsatwork/cornerstone-userscripts/blob/main/store/PRIVACY.md](https://github.com/willswordsatwork/cornerstone-userscripts/blob/main/store/PRIVACY.md)

### Distribution tab

- **Payments:** Free of charge.
- **Visibility:** **Unlisted** is a good first choice. Only people with the link can find and install it, and you can make it Public later. Use **Public** if you want other Cornerstone customers to find it in search. **Private** (trusted testers or a Google Workspace domain) only works if your organization manages Chrome through Google Workspace.
- **Regions:** All regions.

### Test instructions (optional field for reviewers)

```
The extension only works on a Cornerstone OnDemand portal, which needs a customer login, so we cannot provide test credentials. To check the code: the package holds ten plain, unminified scripts, the manifest, background.js (which registers the scripts the user has switched on) and a settings page (settings.html, settings.js, settings.css) that stores the on/off choices with chrome.storage.sync.
- csod-report-settings-export.user.js and csod-report-settings-import.user.js run only on https://*.csod.com/Analytics/ReportBuilder/*, add three buttons (Export settings, Export recipe, Import settings) and call Cornerstone's own Reporting 2.0 API with the page's existing session.
- csod-custom-emails.user.js runs on https://*.csod.com/LMS/* and https://*.csod.com/Email/*, returns at once unless the page contains Cornerstone's email editor, and then adds Export and Import buttons. It reads and fills the page's email form by sending the same form posts as the page's own buttons to the same address.
- csod-learning-assignments.user.js runs on https://*.csod.com/phnx/driver.aspx* and https://*.csod.com/ui/acl-admin-ui/*, and returns at once unless the page is Manage Learning Assignments, an Assignment Summary, Manage Groups or View Group. On assignment pages it opens Assignment Summary pages from the same portal in a hidden frame, clicks their expand links, reads the text and saves a file. For groups it calls Cornerstone's own Groups API (core-group-ui-bff on the portal's api.csod.com host) with the token the group pages hold. Reads: GET groups (search and list), groups/{id}, groups/{id}/criteria, groups/{id}/includedmembers/paged, groups/{id}/excludedusers/paged, attributes, operators, ouDetails, drafts (search), groupadminsettings, and POST userDetails and users/search (name lookups). If a group cannot be read that way, it reads the View Group page in a hidden frame. Writes happen only in Import Group(s), only after the user has reviewed the checks and clicked Save as draft: POST previews (and GET previews/{id}/status) to count the new group's members, then POST drafts to save it as an unpublished draft. It never publishes, edits or deletes a group, and never edits an assignment. Compare Exports and Group Usage read only files the user chooses and send no requests.
- csod-playlists.user.js runs only on https://*.csod.com/ui/lms-learner-playlist/* and adds Export playlist, Export playlists and Import playlist(s) buttons. It calls the same services the playlist pages call, with the page's own session token (POST /services/x/session/v1/session/refresh when it runs out). Reads: GET /services/api/lms/user/{userId}/Playlists and Followed/Playlists (lists), Playlist/{id}/MetaData and Playlist/{id}/TrainingItems, the playlist's cover image, TrainingInfoForPredictiveSearch (catalog search) and externalcontent-service urlscraper/metadata (a link's thumbnail). Writes happen only when the user imports and clicks Import or Create: POST /services/api/lms/Playlist/Create, PATCH /services/x/playlist-service/v1/playlists/{id} (description, privacy), POST Playlist/{id}/TrainingItems and Playlist/{id}/ExternalContent (items), PATCH playlists/{id}/items/{itemId} (comments) and PATCH playlists/{id}/thumbnail (cover image). It never deletes a playlist or an item.
- csod-curricula-export.user.js runs only on https://*.csod.com/LMS/Admin/Curricula/NewUI/* and https://*.csod.com/LMS/Curricula/NewUI/* and adds Export curriculum and Export curricula buttons. It reads only: POST Structure.aspx/GetStructure and GetRecurrenceOptions (the curriculum editor's own read methods), GET /services/api/lms/training/{id}/details, trainingdetails and TrainingInfoForPredictiveSearch. Those services need a session token that the editor pages do not hold, so it reads one from a learner page of the same portal (GET /ui/lms-learner-playlist/UsersPlaylists). To open a curriculum in the editor it loads the Curricula list, posts its search and posts the row's Edit button, as a user would; it never posts a Save, Next or Delete button, so nothing is changed.
- csod-test-export.user.js runs only on https://*.csod.com/Evaluations/Tests/NewUI/* and https://*.csod.com/reports/TestQuestionsAnswers.aspx* and adds Export Tests and Export This Test buttons. It reads the Test Engine list and the Questions and Answers print report of the same portal and saves a file. It never creates, edits or submits a test.
- csod-mp4-video-link.user.js runs only on https://*.csod.com/LMS/Video/Admin/VideoAdminAdd.aspx* and shows the video's MP4 and HLS links, read from the player settings in the page, with Open and Copy links. It sends no requests.
No data leaves the user's browser except requests to that Cornerstone portal and its Cornerstone API host. The screenshots show the dialogs.
```

### Resubmitting after the rejection

1. On the **Store listing** tab, replace the whole Description with the text above, then save the draft.
2. Nothing else was flagged, so the package, screenshots and promo images can stay as they are.
3. Click **Submit for review**. Fixing the description and resubmitting is quicker than appealing, since the review cited a specific sentence.
4. If you bump the version or upload a new package for any other reason, check that the manifest summary still describes the extension in a plain sentence, not a list.

### After you submit

- Review usually takes from a few days to a few weeks. The dashboard emails you when it is approved or rejected.
- **To update:** raise "version" in manifest.json, run package-extension.ps1, and upload the new zip on the **Package** tab.
- People who installed the unpacked version, or the userscripts, should remove them once they install from the store. Otherwise every button appears twice.

### Version 3.1.0 release notes

- Learning assignment JSON import creates a new draft for review, not a submitted assignment.
- New Test export tool for Test Engine list and Questions and Answers print pages, with JSON, Excel, HTML, CSV, Storyline 360 and CSOD Edge Import outputs.
- Updated permissions, tool switches, privacy disclosures and release version.
- Verify publisher authorization, store screenshots and hosted privacy policy before submission.
