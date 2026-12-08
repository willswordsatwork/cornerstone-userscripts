# Privacy policy: Report Settings Toolkit for Cornerstone Reporting 2.0

Effective date: 8 December 2026

Report Settings Toolkit ("the extension") is a browser extension that exports, imports and documents the settings of Cornerstone Reporting 2.0 reports. This policy explains what data it handles and what it does with it.

## Summary

The extension does not collect, store or send your data to its developer or to anyone else. It works only inside your browser and with the Cornerstone portal you are signed in to.

## Where it runs

The extension runs only on Cornerstone Reporting 2.0 pages, whose addresses match `https://*.csod.com/Analytics/ReportBuilder/*`. It does nothing on any other website.

## Data it handles, and how

| Data | How the extension uses it |
|---|---|
| Your Cornerstone session token | The Reporting 2.0 page already holds it. The extension sends it only to that same Cornerstone portal, to read and save reports through Cornerstone's Reporting 2.0 API, as the report builder itself does. The extension never stores the token or sends it anywhere else. |
| Report definitions and calculated fields | Read from Cornerstone when you export, and saved to a file on your computer. Read from a file you choose when you import, and sent to your Cornerstone portal to create or update a report. |
| Names of trainings, organizational units, users and list values | Looked up from your Cornerstone portal only to write a readable report recipe. By default, recipes leave out people's names. |
| Two display preferences | Whether "Choose items before importing" is on and which recipe detail level you chose. They are kept in your browser's local storage for the Cornerstone site and never leave your computer. |

The extension can only see and change what your own Cornerstone account can already see and change.

## What it does not do

- It does not send data to the developer, to analytics services or to any other third party.
- It does not track your browsing or record your activity.
- It does not download or run code from the internet.
- It does not sell or share data, and does not use it for advertising, credit or lending decisions.

## Files you create

Exported settings files and recipes are saved where you choose on your computer. You control who you share them with. Settings files can contain report filters and calculated field formulas, and recipes name the trainings and organizational units used in filters, so check a file before you share it outside your organization.

## Changes to this policy

If the extension ever changes how it handles data, this policy will be updated before the new version is published, and the effective date above will change.

## Contact

Questions about this policy: open an issue at https://github.com/willswordsatwork/cornerstone-userscripts/issues.
