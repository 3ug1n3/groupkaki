# GroupKaki

**Group assignments in Malaysian unis run on chaotic WhatsApp chats. GroupKaki turns them into one board everyone can tick off.**

Built for ILMUcode: Jom Bina (1–8 Dec 2026). First users: my UCCG1003 IoT assignment group at UTAR.

## Features
- Create a group board and share one link (no login)
- Task board: To do → Doing → Done, with owner and deadline
- Submission countdown, overdue tasks highlighted
- Contribution tracker (who finished what)
- Upload the assignment file (PDF/Word) → ILMU (ilmu-glm-5.3) splits it into tasks shared fairly between members
- How-to guide for first-time users and a setup checklist for new boards

## Tech
Plain HTML/CSS/JS · Firebase Firestore (database) · Vercel (hosting + serverless API) · ILMU model

## Setup
1. Create a Firebase project, add a Web app, enable Firestore, and paste `firestore.rules` into Firestore > Rules.
2. Put the web app config in `config.js`.
3. Deploy to Vercel; add `ILMU_API_KEY` env var.
