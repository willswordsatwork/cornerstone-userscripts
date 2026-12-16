## Privacy policy: Copy Kit for Cornerstone

Effective date: 16 December 2026

Copy Kit ("the extension") is a browser extension that exports, imports and documents Cornerstone settings: the settings of Reporting 2.0 reports, custom emails, learning assignments, groups, security roles and learner playlists, the structure of curricula, and Test Engine questions and answers. It can also compare two exports, show which assignments use a group, and show the direct link and caption files of an uploaded video. This policy explains what data it handles and what it does with it.


### Summary

The extension does not collect, store or send your data to its developer or to anyone else. It works only inside your browser and with the Cornerstone portal you are signed in to.

### Where it runs

The extension runs only on Cornerstone portals, on pages whose addresses match:

- https://\*.csod.com/Analytics/ReportBuilder/\* (Reporting 2.0), for the report features.
- https://\*.csod.com/LMS/\* and https://\*.csod.com/Email/\*, for the email features. On these pages it does nothing unless the page shows Cornerstone's custom email editor.
- https://\*.csod.com/phnx/driver.aspx\*, for the learning assignment features. On these pages it does nothing unless the page is Manage Learning Assignments, an Assignment Summary or a learning assignment editor (draft) page.
- https://\*.csod.com/ui/acl-admin-ui/\* (Cornerstone's group pages), for the group features. On these pages it does nothing unless the page is Manage Groups or View Group.
- https://*.csod.com/Security/* and https://*.csod.com/security/*, for the security role features. On these pages it runs only on Security Role Administration and a role's General, Users and Assignment Rules pages. When importing Group constraints or Group dynamic assignment rules, it also reads a session token from https://*.csod.com/ui/acl-admin-ui/app on the same portal to look up Group IDs through that portal's Cornerstone Groups API.
- https://\*.csod.com/ui/lms-learner-playlist/\* (the learner playlist pages), for the playlist features.
- https://\*.csod.com/LMS/Admin/Curricula/NewUI/\* and https://\*.csod.com/LMS/Curricula/NewUI/\* (the curriculum editor and the Curricula list), for curriculum export.
- https://\*.csod.com/Evaluations/Tests/NewUI/AdminTests.aspx (the Test Engine list) and https://\*.csod.com/reports/TestQuestionsAnswers.aspx (a test's Questions and Answers print report), for test export.
- https://\*.csod.com/LMS/Video/Admin/VideoAdminAdd.aspx and VideoAdminConfirm.aspx (Video Admin), for the video and caption links.

You can switch each tool off in the extension's settings; a tool that is off does not run at all.

It does nothing on any other website.

### Data it handles, and how

| Data | How the extension uses it |
|---|---|
| Your Cornerstone session | On Reporting 2.0 pages, the page already holds a session token. The extension sends it only to that same Cornerstone portal, to read and save reports through Cornerstone's Reporting 2.0 API, as the report builder itself does. On email pages, the extension sends the same form requests as the page's own buttons, and your browser includes your Cornerstone sign-in with them as usual. For groups, it takes the session token Cornerstone's group pages hold and sends it only to Cornerstone's own API host for your portal's region (for example us.api.csod.com), to make the same Groups API requests the group pages make. The extension never stores your session or sends it anywhere else. |
| Report definitions and calculated fields | Read from Cornerstone when you export, and saved to a file on your computer. Read from a file you choose when you import, and sent to your Cornerstone portal to create or update a report. |
| Names of trainings, organizational units, users and list values | Looked up from your Cornerstone portal only to write a readable report recipe, or to check a group import (see below). By default, recipes leave out people's names. |
| Custom email settings | When you export, the email's title, addresses, type, timing, language, condition, recipients, Cc, availability, subject and message are read from Cornerstone and saved to a file on your computer. This includes the names of any people listed as recipients or in Cc, as Cornerstone shows them. When you import, they are read from a file you choose and entered into your Cornerstone portal's email form. |
| Learning assignment settings | When you export, the extension opens each Assignment Summary you chose in a hidden frame, expands its sections and reads them: title, ID, status, dates, counts, removal and re-assignment settings, training items, options, schedule, user criteria and modification history. For a draft assignment, it opens the draft editor in a hidden frame and steps through Setup, Options, Schedule, Users and Confirm with Next to read the same settings without saving or submitting. This includes the names of the people who created or changed the assignment, group owners and any users named in the user criteria, with the username and manager Cornerstone shows. It is saved to a file on your computer. It does not read or export the learners assigned the training, only the counts. |
| Learning assignment import | When you import an assignment, the extension reads the JSON export file you choose in your browser. Only after you click Import as Draft does it open a blank Create Assignment page in a hidden frame on your signed-in Cornerstone portal, search the portal's Training and Select Users pickers for the trainings, groups, organizational units and users in the file, fill in the title, description, workflow, future specific due date and Assign New Occurrence setting, and click Save Draft. All requests go only to your own Cornerstone portal using your existing session. It never submits, edits or deletes an assignment. |
| Group settings and criteria | For each group you export, and for each group in an assignment's user criteria, the extension reads the group through Cornerstone's Groups API (or, if it cannot, from the group's page in a hidden frame or the page you are on): title, description, status, Group ID, parent, owner, creator, dates, member count and dynamic criteria with their values. It also lists the people manually added to or manually excluded from the group, with their name, user ID, user name, manager and status. This includes the names of the group's owner and creator and of any users named in its criteria. It is saved to a file on your computer. It does not read or export the members who belong through the group's criteria, only the count. |
| Group import | When you import groups, the extension reads the file you choose in your browser. Before saving anything, it checks the file against your portal through the Groups API: it looks up each field, operator and value by name, looks up each person (the owner and the people added or excluded by hand) by user name or name to find their user ID, checks that the Group ID you chose is not already used, and asks Cornerstone to count the new group's members. Only after you click Save as draft does it send the new group (title, Group ID, description, settings, criteria, parent, owner and the user IDs of the people added or excluded by hand) to your portal, which saves it as an unpublished draft. It never publishes, changes or deletes a group. |
| Files you compare or check for group usage | Compare Exports and Group Usage read only the files you choose, in your browser, and send nothing to Cornerstone or anywhere else. |
| Display preferences | Whether "Choose items before importing" is on, which recipe detail level you chose, and which formats (HTML, JSON, Excel) you last chose for an assignment or group export. They are kept in your browser's local storage for the Cornerstone site and never leave your computer. |
| Video links and captions | On the Video Admin pages, the extension shows the links to the video file that the page already holds (MP4 and HLS), with the names the video was uploaded and stored under, and on the Confirm step the links to its caption files. Its only request is when you click **Download** on a caption file: it fetches that file from your Cornerstone portal and saves it to your computer. |
| Custom email preview and review documents | When you export custom emails, the extension shows them in a preview in your browser before anything is saved. From there you can save the JSON file, an HTML document or a Word document for a reviewer, or copy the review document to your clipboard. The review document repeats each email's settings, recipients, Cc and message, and names the portal and the signed-in user who prepared it (read from the Cornerstone page). Nothing is sent anywhere. |
| Playlists | When you export, the extension reads your playlists through the same services the playlist pages use: title, description, privacy setting, cover image and items, with your comments on them. It leaves out followers and your own transcript status. When you import, it searches your portal's catalog for each training and, only after you click Import or Create, creates the playlist and adds its items, comments and cover image on your portal. It never deletes a playlist or an item. |
| Curricula | When you export, the extension reads each curriculum's details and structure (sections, items and their rules) from your portal, opening the curriculum in the editor in the background the way the Edit button does, and saves the result to a file on your computer. The editor pages hold no session token for Cornerstone's training services, so it reads one from a learner page of the same portal and keeps it only in the open page. It never saves or changes a curriculum. |
| Tests | When you export tests, the extension reads the Test Engine list and each test's Questions and Answers print report from your portal: titles, versions, creators, questions, categories, answer choices and which answers are correct. It saves them to a file on your computer. It never creates, edits or submits a test. |
| Test export choices | The tests you tick are kept in your browser's session storage for that tab, so ticks survive paging; they are deleted when you close the tab. The format you last used and the settings you enter for a Cornerstone Edge Import workbook (including the last test number) are kept in your browser's local storage for the Cornerstone site. They never leave your computer. |
| Your tool settings | Which tools you switched off. They are kept in Chrome's extension storage, which Chrome copies to your other computers if you use browser sync. They are never sent to the developer. |
| An import summary | After an email import, the list of what was added or skipped is kept in your browser's session storage until the page reloads and shows it, then deleted. |
| Assignments you ticked | On Manage Learning Assignments, the assignments you tick (their title, address and the details shown in the list) are kept in your browser's session storage so the ticks survive searching and paging. They are deleted when you close the tab or click Clear selection. |
| Security role settings and optional users | Reads a role's general details, permissions, constraints, dynamic assignment rules and (only if you tick **Users assigned to the role**) the assigned users' IDs, names, organizational units and delegation status from your Cornerstone portal. Used only to show the preview and create the files you save. During import, sends only the role settings, permissions, constraints and (if ticked) dynamic assignment rules from your chosen JSON file to the Cornerstone portal you are signed in to. |
| Security role export format choice | Your chosen export formats (HTML, JSON, Excel) are kept in your browser's local storage (`csod-sr-format`) on that portal so they stay ticked next time. They are never sent to the developer. |


The extension can only see and change what your own Cornerstone account can already see and change.

### What it does not do

- It does not send data to the developer, to analytics services or to any other third party.
- It does not track your browsing or record your activity.
- It does not download or run code from the internet.
- It does not sell or share data, and does not use it for advertising, credit or lending decisions.
- It does not publish, submit, change or delete groups or learning assignments. Group import only saves new, unpublished drafts when you click Save as draft, and learning assignment import only saves new drafts when you click Import as Draft and never submits them.
- It does not create, change or submit tests; test export only reads.
- It does not delete security roles, and it does not import or remove individual user assignments. Security role export only reads (it cancels the edit wizard without saving). Security role import creates or updates roles only when you click **Import**, defaults new roles to inactive and skips dynamic assignment rules unless you explicitly tick **Import dynamic assignment rules**.

### Files you create

Exported settings files, email files, recipes, assignment details, group exports, security role exports, playlist exports, curriculum exports, test exports, email review documents, Excel summaries, comparison reports and group usage reports are saved where you choose on your computer. You control who you share them with. Settings files can contain report filters and calculated field formulas; recipes name the trainings and organizational units used in filters; email files contain the full message text and the names of people in recipients or Cc; assignment details, group exports and Excel summaries name the groups, organizational units and users in each assignment's user criteria and each group's criteria, and the people added to or excluded from groups by hand; security role exports contain role names, IDs, permissions, constraints, organizational unit and group names, dynamic assignment rules and, if you chose to include them, the names, user IDs and organizational units of assigned users; playlist files hold your item comments and any custom cover images; curriculum files and learner guides describe your training and its rules; email review documents repeat the emails and name the person who prepared them; test exports contain answer keys and the names of the people who created the tests, so treat them as confidential; comparison and usage reports repeat what is in the files they were made from. Check a file before you share it outside your organization.


### Changes to this policy

If the extension ever changes how it handles data, this policy will be updated before the new version is published, and the effective date above will change.

### Contact

Questions about this policy: open an issue at [https://github.com/willswordsatwork/cornerstone-userscripts/issues](https://github.com/willswordsatwork/cornerstone-userscripts/issues).