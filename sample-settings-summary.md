# Report settings: Compliance Training Status

- **Data source:** Transcript
- **Description:** Open compliance training by employee, with days past due.
- **Exported:** 2026-12-08 (Reporting 2.0 version 26.3.1)

## Custom fields

- **User > Business Unit** (group: Employee Details), type: Text

## Calculated fields (in creation order)

### 1. Completed Date or Today

The completed date, or today for open training.

**Output:** Date/time · **User time zone:** Yes · **Public:** Yes

```
IFNULL([Transcript].[Transcript Completed Date], TODAY())
```

### 2. Days Past Due

Days from the due date to completion (or today).

**Output:** Number · **Decimals:** 0 · **Public:** Yes

```
DATEDIFF(day, [Transcript].[Transcript Due Date], [Calculated Fields].[Completed Date or Today])
```

### 3. Training Link

Opens the training details page.

**Output:** Text · **Public:** Yes

```
CONCAT("https://yourportal.csod.com/DeepLink/ProcessRedirect.aspx?module=lodetails&lo=", [Training].[Training Object ID])
```

Contains a web address.

## Columns

| # | Field | Column title | Aggregation |
| --- | --- | --- | --- |
| 1 | User > User ID |  |  |
| 2 | User > User Full Name | Employee |  |
| 3 | User > Business Unit (custom field) |  |  |
| 4 | Training > Training Title |  |  |
| 5 | Training > Training Type |  |  |
| 6 | Transcript > Transcript Status | Status |  |
| 7 | Transcript > Transcript Registration Date |  |  |
| 8 | Transcript > Transcript Due Date |  |  |
| 9 | Transcript > Transcript Completed Date |  |  |
| 10 | Transcript > Curriculum (Transcript) > Curriculum Title (Transcript) |  |  |
| 11 | Calculated Fields > Completed Date or Today |  |  |
| 12 | Calculated Fields > Days Past Due |  |  |
| 13 | Calculated Fields > Training Link |  |  |

## Filters

1. **Training > Training Type** is one of: Online Class; Curriculum
2. **AND** ( **Transcript > Transcript Status** is one of: Registered; In Progress
3. **OR** **Transcript > Transcript Due Date** is in the last: 90 days ) (required)
4. **AND** **User > User Status** is one of: Active (not editable)
5. **AND** **Training > Training Title** is one of: (no default)
6. **AND** **User > Manager** is one of: 1 person (names left out)

Logic: `1 AND (2 OR 3) AND 4 AND 5 AND 6`

## Sorting, summary and chart

### Sorting

1. Calculated Fields > Days Past Due, descending

### Chart

- **Type:** Column
- **Title:** Open training by status
- **Measure:** Count unique of User > User ID
- **Dimension:** Transcript > Transcript Status
- **Labels:** Yes, **legend:** No

## Report options

| Option | Setting |
| --- | --- |
| Show distinct rows only | Yes |
| Show the section name as a prefix in column headers | No |
| Show the report header | Yes |
| Show the filter criteria | Yes |
| Run the report automatically when it is opened | No |
| Show summary rows only | No |
| Merge summary cells | Yes |
| Show the grand summary | Yes |
| Apply the report owner's constraints | No |
| Publish to dashboards | No |

## Viewer and snapshot preferences (exporting user)

| Setting | Value |
| --- | --- |
| Viewer: show filters | Yes |
| Viewer: show chart | Yes |
| Snapshot: notify me when it is ready | Yes |
| Snapshot: row limit | 100,000 |

## Sharing and delivery

- The source report is shared with 1 organizational unit.
- Delivery: weekly at 07:00 on Monday (schedule `0 7 ? * MON`) (Central Standard Time), as Excel, to 2 recipients.
