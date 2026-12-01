# GroupKaki

**Group assignments in Malaysian unis run on chaotic WhatsApp chats. GroupKaki turns them into one board everyone can tick off.**

Built for ILMUcode: Jom Bina (1–8 Dec 2026). First users: my UCCG1003 IoT assignment group at UTAR.

## Features
- Create a group board and share one link (no login)
- Task board: To do → Doing → Done, with owner and deadline
- Submission countdown, overdue tasks highlighted
- Contribution tracker (who finished what)
- ✨ Paste the brief or WhatsApp chat → ILMU generates tasks

## Tech
Plain HTML/CSS/JS · Supabase (database) · Vercel (hosting + serverless API) · ILMU model

## Setup
1. Create a Supabase project, run `supabase.sql` in the SQL Editor.
2. Put the project URL and anon key in `config.js`.
3. Deploy to Vercel; add `ILMU_API_URL`, `ILMU_API_KEY`, `ILMU_MODEL` env vars.
