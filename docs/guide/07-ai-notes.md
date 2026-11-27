# AI notes & email

When the transcript is ready, core asks **Claude Code** (the `claude` CLI on this PC) to write the notes. Claude never gets raw files. It works only through our **MCP server**, and only with an allow-listed set of its tools.

<!-- diagram:ai -->

## The run

`server/src/summarize.ts` runs:

```bash
claude -p "<server/prompts/mom.md + server/prompts/templates/<template>.md>" \
  --mcp-config ~/WMT-Notetaker/mcp.json --strict-mcp-config \
  --allowedTools mcp__wmt-notetaker__get_meeting,get_transcript,get_participants,save_summary,save_action_items \
  --output-format json --max-turns 12
```

1. `get_meeting` and `get_participants`: title, date, attendees, and talk time per speaker.
2. `get_transcript`: timestamped lines `[m:ss] Speaker (lang): text`, paged with `offset`/`limit` for long meetings.
3. `save_summary` (called once): overview, key points, decisions, topics (title + start + summary), next steps, sentiment, and the **MOM** in Markdown.
4. `save_action_items` (called once): task, owner, due date, `quote_ts` (the second it was said) and priority.

The output is always in **English**, even for Hindi or Gujarati meetings. A short original-language quote is kept only when the exact words matter. The output and its cost are logged in the meeting's `claude.log`.

## Templates

Choose a template under *Settings → AI notes*, or regenerate from a meeting's Summary tab:

| Template | Focus |
|---|---|
| `standard` | General meeting |
| `client_call` | Client requirements, commitments, risks, follow-ups |
| `standup` | Yesterday / today / blockers per person |
| `sprint_planning` | Scope, estimates, owners, sprint goal |
| `interview` | Candidate signals, strengths, concerns, recommendation |

Prompts live in `server/prompts/`. Edit them to change the style of the notes, with no code change needed.

## MCP server tools

`server/mcp/src/index.ts` is a stdio MCP server named `wmt-notetaker`, using the same SQLite file as core.

| Tool | Does |
|---|---|
| `list_meetings` | Recent meetings: id, title, date, status, duration |
| `get_meeting` | Metadata, attendees, existing summary |
| `get_transcript` | Paged transcript lines |
| `get_participants` | Attendees (with emails) and speakers with talk time |
| `search_transcripts` | Full-text search across all meetings |
| `save_summary` | Store summary + MOM |
| `save_action_items` | Replace a meeting's action items |
| `list_action_items` | Open (or all) items across meetings, optionally for one owner |

You can also add it to your own Claude Code and ask questions about past meetings:

```bash
claude mcp add wmt-notetaker -- bun ~/WMT/WorkSpace/Demo/wmt-notetaker/server/mcp/src/index.ts
```

## Recap email

`server/src/email.ts` builds an HTML recap with:
- the summary, decisions and action items with owners;
- the MOM;
- `transcript.txt` attached.

**Recipients** are the calendar attendees merged with the bot's roster, plus any *extra recipients* from Settings. The email is sent from your Google account through the Gmail API.

**Email mode** (Settings):
- `review` (default): a draft appears in the meeting's Email tab, and you click **Send**.
- `auto`: sent as soon as the notes are ready.
- `off`: no email.
