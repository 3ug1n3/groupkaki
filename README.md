# GroupKaki 📚

> **One shared board for your group assignment — split the work with AI, track who's actually doing it, and merge everyone's parts into one submission.**

**Live:** https://groupkaki.vercel.app

**Try it in 30 seconds:** open the link → tap **“Try a demo board”** → you land on a pre-filled board (3 members, 6 tasks in mixed states, an overdue task, checklists, a saved brief). No account needed — share the board link with anyone and they're in.

Built with ILMUcode during **Jom Bina (1–7 Dec 2026)**.

---

## Who it's for

My UTAR coursemates — Malaysian university students doing group assignments. The workflow is always the same, and always the same pain:

- **WhatsApp chaos** — decisions buried in 300 messages, nobody knows who does what.
- **Free-riders** — the quiet ones only appear at submission week, and nobody wants to be the one to call them out.
- **Last-minute merging** — five separate Google Docs stitched together at 3am the night before, with duplicated sections and missing references.

GroupKaki replaces the group chat as the single source of truth: one board, live for everyone, with AI doing the splitting, checking and nudging.

## How ILMU is used

Every AI feature runs on **ilmu-glm-5.3** through the **Anthropic-compatible `/v1/messages` API**, called from one Vercel serverless function ([api/breakdown.js](api/breakdown.js)):

| Feature | What the model does |
| --- | --- |
| **Split assignment file** | Reads the brief (PDF/Word/text) → 6–15 tasks shared fairly by effort and marks |
| **AI re-split** | A member left? Redistributes their unfinished tasks by workload |
| **Ask Kaki** | Chat assistant that answers questions from a live JSON of the board |
| **Check my work** | Marks a member's submitted part against the brief → score, covered/missing, tips |
| **Rubric marks** | Estimates marks per rubric criterion with evidence quotes for the combined report |
| **AI checklist** | Breaks one task into 3–6 concrete sub-steps |
| **Weekly summary** | “What happened this week?” → done / progress / risks / next steps |
| **Free-rider nudges** | Writes the polite (or firmer) WhatsApp message for a quiet member |
| **Minutes → tasks** | Pastes meeting/WhatsApp decisions → board updates you approve |
| **Notes helper** | Improve / shorten / translate EN↔BM on selected notes text |
| **Merge transitions** | Short intro + linking sentences for the final report (never rewrites student text) |

## Features

**Plan** — templates for 5 assignment types · AI split & re-split · milestones · dependencies (waiting-on) · minutes → tasks · duplicate board for next semester

**Do** — task board with optional Review column · priorities & tags · subtask checklists · link attachments · time tracking · shared group notes (markdown, live) · reminders

**Track** — 5 views: Board / List / Calendar / Timeline / Workload · overdue alerts · notifications inbox · “I'm stuck” anonymous flag · free-rider radar · Ctrl+K global search

**Finish** — plagiarism pre-check between parts · AI rubric marks · merge into one .docx with contribution table · contribution summary for peer evaluation · .ics calendar export

**Team** — WhatsApp daily digest · meeting finder · team health · weekly AI summary · EN / BM full app · installable PWA · view-only lecturer link · dark mode

## Tech stack

Plain HTML/CSS/JS (no framework) · Firebase Firestore (realtime database) · Vercel (hosting + serverless) · ILMU (ilmu-glm-5.3, Anthropic-compatible API)

```mermaid
graph LR
  subgraph Browser
    UI[index.html + style.css + app.js]
    SW[sw.js - PWA shell cache]
    UI --> SW
    PDF[pdf.js / mammoth / docx<br/>lazy-loaded]
    UI --> PDF
  end
  subgraph Vercel
    API[api/breakdown.js<br/>11 AI modes]
  end
  subgraph Firebase
    FS[(Firestore<br/>groups / tasks / members<br/>comments / activity / notes)]
  end
  subgraph ILMU
    LLM[ilmu-glm-5.3<br/>/v1/messages]
  end
  UI -->|Firestore SDK - live snapshots| FS
  UI -->|POST mode+data| API
  API -->|prompt| LLM
  LLM -->|JSON| API
  API -->|JSON| UI
```

## Setup

1. Create a Firebase project, add a Web app, enable Firestore, paste `firestore.rules` into Firestore → Rules.
2. Put the web app config in `config.js`.
3. Deploy to Vercel; add env vars `ILMU_API_URL`, `ILMU_API_KEY`, `ILMU_MODEL`.

## Screenshots

| | |
| --- | --- |
| ![Home with demo board](docs/screens/home.png) | ![Board view](docs/screens/board.png) |
| ![Workload view](docs/screens/workload.png) | ![Final report builder](docs/screens/report.png) |

*(placeholders — drop real screenshots into `docs/screens/`)*
