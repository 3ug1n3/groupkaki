// GroupKaki — main app logic (Firebase Firestore)
// Heavy libraries (pdf.js, mammoth, docx) load lazily inside their functions.
// Firebase Auth is deferred: the stub below loads the real module on first use,
// which trims the startup bundle by the whole auth SDK.
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import { getFirestore, collection, doc, addDoc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, writeBatch, orderBy, query, onSnapshot, serverTimestamp }
  from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";
const app = initializeApp(window.GK_CONFIG);
const fdb = getFirestore(app);

// Deferred Firebase Auth: real functions are swapped in once the module loads.
let realAuth = null;
const authReady = (async () => {
  const mod = await import("https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js");
  realAuth = mod.getAuth(app);
  mod.onAuthStateChanged(realAuth, (u) => setUser(u));
  return mod;
})();
let user = null;
const authQueue = [];
function setUser(u) {
  user = u;
  $("#signInBtn")?.classList.toggle("hidden", !!u);
  $("#userBox")?.classList.toggle("hidden", !u);
  $("#signOutBtn")?.classList.toggle("hidden", !u);
  if (u) {
    $("#userName") && ($("#userName").textContent = (u.displayName || u.email || "").split(" ")[0]);
    $("#userPic") && ($("#userPic").src = u.photoURL || "");
    for (const b of localBoards()) { try { setDoc(doc(userBoards(), b.id), b, { merge: true }); } catch {} }
    if (groupId && groupName) rememberBoard(groupId, groupName, groupMeta.subject, groupMeta.due);
  }
  showMyBoards();
}

const col = (...p) => collection(fdb, "groups", ...p);
const now = () => new Date().toISOString();
const $ = (s) => document.querySelector(s);
const groupId = new URLSearchParams(location.search).get("g");
const viewOnly = new URLSearchParams(location.search).get("view") === "1"; // read-only share for lecturers
let members = [], tasks = [], aiTasks = [], groupName = "", groupMeta = {}, myOwner = null;

const today = () => new Date(new Date().toDateString());
const daysUntil = (d) => Math.round((new Date(d + "T00:00:00") - today()) / 86400000); // local dates
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const lsGet = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };

// ---------- Small UI helpers ----------
// Inline SVG icons: one 16px stroke set for menus and toolbars (no emoji in buttons).
const ICONS = {
  split: '<path d="M4 5h8M4 9h5M4 13h8M11 9l3 3-3 3"/>',
  share: '<circle cx="6" cy="12" r="2.5"/><circle cx="13" cy="6" r="2.5"/><circle cx="13" cy="18" r="2.5"/><path d="M8.2 10.8l2.6-3.4M8.2 13.2l2.6 3.4"/>',
  eye: '<path d="M2 12s3-6 10-6 10 6 10 6-3 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  cal: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M8 3v4M16 3v4M3 10h18"/>',
  digest: '<path d="M4 6h12M4 11h12M4 16h7"/><circle cx="17" cy="16" r="3"/>',
  meet: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M8 9v6M13 9v4M16 12v3"/>',
  health: '<path d="M12 20s-7-4.5-7-10a4 4 0 018-1.5A4 4 0 0119 10c0 5.5-7 10-7 10z"/>',
  contrib: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  bell: '<path d="M6 9a6 6 0 0112 0c0 5 2 6 2 6H4s2-1 2-6"/><path d="M10 20a2 2 0 004 0"/>',
  report: '<path d="M6 3h9l4 4v14H6z"/><path d="M15 3v4h4M9 12h6M9 16h6"/>',
  dup: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 00-2-2H6a2 2 0 00-2 2v8a2 2 0 002 2h2"/>',
  minutes: '<path d="M5 4h11l3 3v13H5z"/><path d="M9 9h6M9 13h6M9 17h3"/>',
  milestone: '<path d="M6 3v18M6 4h9l-2 3 2 3H6"/>',
  stuck: '<path d="M12 3a6 6 0 00-3.5 10.9c.6.5.9 1 .9 1.6h5.2c0-.6.3-1.1.9-1.6A6 6 0 0012 3z"/><path d="M10 19h4"/>',
  kaki: '<path d="M21 12a8 8 0 01-8 8H4l2.5-3A8 8 0 1121 12z"/>',
};
const icon = (name, size = 16) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ""}</svg>`;
const initials = (n) => String(n || "?").trim().split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
const colorOf = (id) => { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return "c" + (h % 6); };
const avatar = (m) => m ? `<em class="av ${colorOf(m.id)}" title="${esc(m.name)}">${esc(initials(m.name))}</em>` : `<em class="av none" title="Unassigned">?</em>`;
const fmtDate = (d) => new Date(d + "T00:00:00").toLocaleDateString("en-MY", { day: "numeric", month: "short" });
let toastTimer;
function toast(msg) { const t = $("#toast"); t.textContent = msg; t.classList.add("show"); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 2200); }

// ---------- Language (EN / BM) ----------
const STR = {
  en: {
    guide: "Guide", signIn: "Sign in with Google", signOut: "Sign out",
    heroTitle: "Stop chasing your groupmates in WhatsApp.", heroText: "One shared board for the whole assignment. Split the parts, see who has finished, and send a nudge when someone goes quiet.",
    ctaCreate: "Create a board", ctaBoards: "Open my boards",
    step1b: "Make a board", step1s: "Name the assignment, add the due date and your groupmates.",
    step2b: "Share one link", step2s: "Paste it in the group chat. Nobody needs to install anything.",
    step3b: "Tick off your part", step3s: "Everyone sees progress live, and who still owes work.",
    myBoards: "My boards", signInHint: "Sign in to keep your boards on every device.",
    newBoard: "New board", labelName: "Assignment name", labelSubject: "Subject code", labelDue: "Due date",
    labelMembers: "Group members", onePerLine: "one name per line", createBoard: "Create board",
    phName: "e.g. IoT Smart Home Report", addTaskPh: "Add a task, e.g. Write Part A introduction",
    editBoard: "Edit board", taskTitle: "Task title", whoDoing: "Who is doing it",
    copyInvite: "Copy invite link", myTasks: "My tasks", dailyUpdate: "Daily update", splitFile: "Split assignment file",
    setupHead: "Get your group started", hide: "Hide",
    setup1b: "Add the tasks", setup1s: "Type each part of the assignment in the bar below and pick who does it.",
    setup2b: "Send the invite link", setup2s: "Copy the link and paste it in your group WhatsApp.",
    setup3b: "Start the first task", setup3s: "Tap Start on your part so the group sees things moving.",
    add: "Add", colTodo: "To do", colDoing: "Doing", colDone: "Done",
    whoDone: "Who has done their part", contribSummary: "Contribution summary",
    alertAria: "Scroll to the first task needing attention",
    digestTitle: "Daily update for the group", digestHint: "Copy this and send it to the group chat so everyone knows where things stand.",
    copy: "Copy", openWA: "Open WhatsApp", close: "Close",
    contribTitle: "Contribution summary", contribHint: "For peer evaluation reports. Copy and paste it into your submission.", copyText: "Copy as text",
    renameKeeps: "renaming keeps their tasks", editHint: "Remove a name and save: their tasks become unassigned. New names join the board.",
    cancel: "Cancel", saveChanges: "Save changes",
    reSplitTitle: "Share their tasks with the others using AI", unassignInstead: "Unassign all instead", saveAssign: "Save assignment",
    aiTitle: "Split the assignment for us",
    aiHint: "Upload the assignment question (PDF or Word) and GroupKaki will read it, break it into tasks and share them fairly between your members. You can check everything before adding.",
    dropTitle: "Choose the assignment file", dropSub: "PDF, Word (.docx) or text · or drag it here",
    pasteAlt: "Or paste the text instead", pastePh: "Paste the brief, or your group's WhatsApp discussion…",
    readSplit: "Read and split", addThese: "Add these tasks",
    g1h: "One board for your group", g1p: "Every task of the assignment lives here: who is doing it, when it's due, and whether it's done. Anyone with the link can see and update it.",
    g2h: "Move your own tasks", g2p: "Find the task with your name. Tap Start when you begin and Mark done when you finish. Tap the name to change who owns a task.",
    g3h: "More options in •••", g3p: "Change the due date, send a friendly reminder on WhatsApp, or delete a task. Late tasks turn red so nothing slips.",
    g4h: "See who has done their part", g4p: "The bars at the bottom fill up as each person finishes. Sign in with Google to keep all your boards on every device.",
    skip: "Skip", next: "Next", gotIt: "Got it",
    unassigned: "Unassigned", taskAdded: "Task added", markedDone: "Nice, marked as done", movedDoing: "Moved to Doing", movedTodo: "Moved to To do",
    colStart: "Start", colMarkDone: "Mark done", colReopen: "Reopen", changeOwner: "Change owner", moreOptions: "More options",
    remindWA: "Remind on WhatsApp", moveBack: "Move back to To do", deleteTaskBtn: "Delete task", overduePrefix: "Overdue",
    taskDeleted: "Task deleted", deleteTask: "Delete this task?", dueUpdated: "Due date updated", ownerUpdated: "Owner updated",
    noTasksYet: "No tasks yet", tasksDone: "tasks done",
    emptyTodo: "Nothing here yet — add your first task in the bar above, or try a template when you create the board.",
    emptyTodoFiltered: "No tasks waiting for this member. Untick “My tasks” to see everyone's.",
    emptyDoing: "All quiet here. Tap Start on a task when you begin it — your group will see it move.",
    emptyDone: "Nothing finished yet. When you complete a task, it lands here and the bar below fills up.",
    daysLeft: "days left", dayLeft: "day left", daysLate: "days late", daysToSubmit: "days to submit", dayToSubmit: "day to submit",
    dueTodayLbl: "due today", noBoards: "No boards yet. Create one, or open an invite link from your group chat.", copyThisLink: "Copy this link:",
    boardNotFound: "Group not found.", loadError: "Could not load the board. Check your connection and refresh.",
    boardSaved: "Board updated", boardSaveErr: "Could not save: ", saveErr: "Could not save that change. Try again.", moveErr: "Could not move that task. Try again.", delErr: "Could not delete that task. Try again.",
    tasksReassigned: "Tasks reassigned", splitAdded: "tasks added and shared out",
    digestGreet: "Eh guys, update for", digestOverdue: "Overdue", digestDueToday: "Due today", digestDueTomorrow: "Due tomorrow",
    digestWorking: "Working on it now", digestProgress: "Progress", digestDone: "done", digestKeep: "keep it up",
    digestCopied: "Digest copied to clipboard", digestAsk: "Ask the AI to share the tasks fairly…",
    aiShared: "AI shared out the tasks. Change any owner below, then save.",
    aiFallback: "AI could not re-split — shared out evenly instead. Change any task below if you like.",
    whichYou: "Which one is you?", pickHint: "Pick your name to see only your tasks.", showing: "Showing: ",
    myTasksCopied: "Summary copied to clipboard", myTasksTitle: "Contribution summary",
    reminderMsg: "Eh {who}, quick check for {group} 🙏", reminderCan: "Can update on the board once done?",
    needName: "Give the board a name and at least one member.", saving: "Saving…",
    removedAskAI: "will be removed from the board.", unfinished: "unfinished task(s) still belong to them.",
    okAISplit: "OK = share their tasks with the others using AI", cancelUnassign: "Cancel = remove and leave tasks unassigned",
    overdueTasks: "overdue", dueToday: "due today", dueTomorrow: "due tomorrow", taskS: "task", tasks: "tasks",
    noMembers: "No members.", noFinished: "No finished tasks yet.",
    aiStatusNo: "No tasks found. Try pasting the text instead.", aiStatusShared: "tasks, shared between", membersWord: "members. Change anything, then add.",
    aiNeedFile: "Upload the assignment file or paste the text first.", aiReading: "Reading the assignment and splitting the work…",
    readingFile: "Reading", aiNoText: "Couldn't find text in this file. If it's a scanned PDF, paste the text instead.",
    aiWords: "words read · tap Read and split", aiError: "The AI couldn't read that. Try again in a moment.",
    boardSetupDone: "Board is all set up 🎉", inviteCopied: "Invite link copied. Paste it in your group chat.",
    kakiTitle: "Ask Kaki", kakiHello: "Hai! I'm Kaki 👋 Ask me anything about this board.", kakiAskPh: "Ask Kaki anything…", kakiSend: "Send",
    kakiErr: "Kaki couldn't answer just now. Try again.", kakiChip1: "What should I do next?", kakiChip2: "Who is behind?", kakiChip3: "What's due this week?",
    checkMyWork: "Check my work", checkTitle: "Check my work",
    checkDropTitle: "Choose your part (PDF, Word or text)", checkDropSub: "PDF, Word (.docx) or text · or drag it here",
    checkPasteAlt: "No brief saved — paste the requirements instead", checkBriefPh: "Paste the assignment requirements / marking rubric…",
    checkGo: "Check against the task", checkNeedWork: "Upload your part first (or at least 40 characters of text).",
    checkReading: "Reading your work and checking it against the task…", checkScoreLbl: "coverage score",
    checkCovered: "Covered", checkMissing: "Still missing", checkTips: "Tips to improve", checkSaved: "Check saved to the task",
    teamHealth: "Team health", healthHint: "Who has been active, and who needs a nudge.", healthFlag: "Needs attention",
    lastActive: "Last activity", never: "never", today: "today", yesterday: "yesterday", daysAgo: "days ago",
    inactive: "inactive", days: "days", nudgeBtn: "Nudge", nudgeTitle: "Nudge", nudgeWriting: "Asking Kaki to write a friendly message…",
    nudgeFirmer: "Write a firmer one", nudgeSend: "Open WhatsApp",
    saveAsPart: "Save as my part", partSaved: "Your part is saved for the final report",
    buildReport: "Build final report", reportHint: "Pick and order the saved parts, then download one .docx with everything.",
    reportSmoothLbl: "Let AI smooth the transitions", reportDownload: "Download .docx", reportNone: "No saved parts yet. Use 'Check my work' → 'Save as my part' first.",
    reportPickOne: "Tick at least one part.", reportBuilding: "Building the document…",
    reportSmoothFail: "AI transitions skipped (report still builds).", reportDone: "Report downloaded",
    rpEmptyTitle: "No saved parts yet",
    rpEmptyStep1: "1. Open a task and use “Check my work” to upload your part of the report.",
    rpEmptyStep2: "2. Press “Save as my part” — then come back here and build the final .docx.",
    rpEmptyGo: "Start step 1 on a task",
    reportContents: "Contents", reportAppendix: "Appendix: Contribution", due: "Due date",
    reportColMember: "Member", reportColTasks: "Tasks assigned", reportColDone: "Tasks done",
    installApp: "Install app", installDone: "GroupKaki installed 🎉",
    labelTemplate: "Start from template", tplBlank: "Blank board — I'll add tasks myself",
    cfFileLbl: "Assignment file (optional)", cfDropTitle: "Drop the assignment brief here",
    cfDropSub: "PDF, Word (.docx) or text — AI splits it into tasks for everyone",
    cfReadingMeta: "Reading the brief… (name, subject, due date fill in below)", cfFileReady: "Ready — fields below are filled from the brief; edit as you like",
    cfTemplateLink: "No file? Start from a template", cfFromCreate: "Assignment brief (uploaded)",
    cfSplitting: "splitting into tasks…",
    tplReport: "Written report", tplSlides: "Presentation + slides", tplLab: "Lab report", tplCase: "Case study", tplCode: "Programming project",
    recentActivity: "Recent activity", actEmpty: "Nothing yet. Things your group does will show up here.",
    allDoneText: "All done — submit it and go makan.",
    act_created: 'added "{task}"', act_moved: 'moved "{task}"', act_done: 'finished "{task}" 🎉', act_reopened: 'reopened "{task}"',
    act_assigned: 'reassigned "{task}"', act_checked: 'checked "{task}" ({score}/100)', act_deleted: 'deleted a task', someone: "Someone",
    reSplitAsking: "Asking the AI to share the tasks fairly…",
    breakItDown: "Break it down", checklistOpen: "Checklist", checklistAsking: "Asking the AI for the sub-steps…",
    checklistReady: "Checklist added to the task", checklistNone: "No checklist yet.",
    checklistAllDone: "All sub-steps done — nice!", checklistRedo: "Ask AI again",
    planMeeting: "Plan a meeting", meetTitle: "Plan a meeting",
    meetHint: "Tap the times you are free for the next 7 days. Everyone does the same, and Kaki finds the overlap.",
    meetYou: "You are:", metSaved: "saved", meetSave: "Save my slots", meetSaved: "Your slots are saved",
    slot_morning: "Morning", slot_afternoon: "Afternoon", slot_evening: "Evening",
    meetFree: "free", meetNoOverlap: "No one has saved free slots yet. Be the first!",
    meetPickName: "Pick your name first (My tasks), then plan the meeting.", meetPropose: "Propose on WhatsApp",
    meetProposeL1: "Proposed", meetProposeMiss: "can't make it", meetAddCal: "Add to calendar",
    icsExport: "Add deadlines to calendar", icsNone: "No task deadlines to export yet.", icsDone: "Calendar file downloaded: ",
    viewShare: "Share view-only link", viewShareCopied: "View-only link copied — send this to your lecturer.", viewBadge: "View only",
    darkMode: "Dark mode", lightMode: "Light mode",
    ctaDemo: "Try a demo board", demoBuilding: "Building the demo…", loadingBoard: "Loading board…",
    loadStuck: "Could not load — tap to retry",
    rubricTitle: "Check marks against the rubric first", rubricDropTitle: "Upload the marking rubric",
    rubricDropSub: "PDF, Word (.docx) or text · or drag it here", rubricPastePh: "…or paste the rubric here",
    rubricGo: "Check against rubric", rubricNeed: "Upload or paste the rubric first.",
    rubricNeedReport: "No saved parts to check — save parts via 'Check my work' first.",
    rubricMarking: "Marking your report against the rubric…", rubricDone: "Rubric check done",
    notifToggle: "Enable reminders", notifOnLbl: "Reminders on", notifOff: "Reminders off",
    notifGranted: "Reminders on — you'll be nudged here.", notifDenied: "Notifications blocked in your browser settings.",
    notifUnsupported: "This browser doesn't support notifications.",
    notifDueSoonT: "Due tomorrow", notifDueSoonB: "is due tomorrow — start on it today!",
    notifOverdueT: "Overdue task", notifOverdueB: "is overdue. The group is waiting.",
    notifMovedT: "Your task moved", notifMovedB: "was moved to Doing.",
    notifRemindT: "Reminder", notifRemindB: "Your saved reminder",
    remindMe: "Remind me", remindWhenLbl: "Remind me at", remindBadTime: "Pick a time in the future.",
    remindSetBtn: "Set reminder", rp1h: "In 1 hour", rptonight: "Tonight 9pm", rptomorrow: "Tomorrow 9am",
    remindSet: "OK — I'll remind you then.",
    moveUp: "Move up", moveDown: "Move down", taskCardHint: "Task card", skipToBoard: "Skip to board",
    simTitle: "Check parts don't overlap (plagiarism risk)", simHint: "Compares the saved parts with each other and flags sections that are too similar — catch it before the lecturer does.",
    simGo: "Run overlap check", simNeedTwo: "Pick at least two parts to compare.", simRunning: "Comparing parts…",
    simExplain: "Similarity between each pair of parts. Under 12% is normal; 25%+ means real overlap.",
    simHigh: "too similar", simWarn: "Heads up — some parts overlap heavily. Rewrite them before submitting.",
    imStuck: "I'm stuck", stuckTitle: "I'm stuck 🤫",
    stuckHint: "Tell the group privately — nobody sees who sent this. They'll just get a nudge that someone needs a hand.",
    stuckWhich: "Which task?", stuckNoteLbl: "Anything to add? (optional)", stuckNotePh: "e.g. not sure how to start, need the dataset…",
    stuckSend: "Send anonymously", stuckNeedTask: "Pick the task you're stuck on.",
    stuckSent: "Sent — the group has been flagged anonymously.", stuckBanner: "Someone is stuck and could use a hand",
    stuckHelp: "Offer help on WhatsApp", stuckResolveT: "Mark as helped",
    minutesTitle: "Minutes → tasks", minutesHint: "Paste what your group agreed in the meeting or WhatsApp. Kaki turns the decisions into board updates you can check before applying.",
    minutesPh: "Paste the meeting minutes or WhatsApp discussion…", minutesGo: "Read the minutes", minutesNeed: "Paste the minutes first.",
    minutesReading: "Reading the minutes and finding the decisions…", minutesNone: "No decisions found that change the board.",
    minutesApply: "Apply updates", minutesApplied: "Board updated from the minutes",
    commentsTitle: "Comments", commentPh: "Write a comment… use @name to mention someone", commentSend: "Send",
    noComments: "No comments yet — start the discussion here.", mentionedYou: "You were mentioned in a comment!",
    priority: "Priority", prio_urgent: "Urgent", prio_high: "High", prio_normal: "Normal", prio_low: "Low",
    prioUrgent: "Urgent", prioHigh: "High", prioNormal: "Normal", prioLow: "Low",
    tagsLbl: "Tags:", tag_report: "report", tag_slides: "slides", tag_research: "research", tag_coding: "coding", tag_other: "other",
    tagReport: "report", tagSlides: "slides", tagResearch: "research", tagCoding: "coding", tagOther: "other",
    tagsUpdated: "Tags updated",
    allPriorities: "All priorities", allTags: "All tags", allMembers: "All members", filterClear: "Clear",
    emptyFiltered: "No tasks match these filters.",
    viewBoard: "Board", viewList: "List", viewCalendar: "Calendar", viewTimeline: "Timeline",
    thTitle: "Task", thOwner: "Owner", thStatus: "Status",
    waitingOn: "Waiting on…", waitingOnShort: "waiting", depsHint: "This task stays Blocked until the task it waits on is done.",
    depsPick: "Waits on", depsNone: "— nothing (not blocked) —", depsCycle: "That would create a circular wait — pick another task.",
    depsSaved: "Dependency saved", blockedToast: "This task is blocked — finish what it's waiting on first.",
    clAddPh: "Add a subtask, e.g. Find 3 references", clAddBtn: "Add",
    notesTitle: "Group notes", notesHint2: "references, ideas, links", notesEmpty: "No notes yet — add references, ideas and links here.",
    notesEdit: "Edit", notesDone: "Done", notesPh: "Shared notes… **bold** # heading - list item [link](https://…)",
    notesSavedHint: "saves automatically as you type",
    weeklyBtn: "What happened this week?", weeklyTitle: "What happened this week?", weeklyReading: "Reading the week's activity…",
    weeklyDoneL: "Done this week", weeklyProgL: "Progress", weeklyRiskL: "Risks", weeklyNextL: "Next steps",
    notesConflict: "Someone else changed the notes while you were editing. Cancel and re-open to see their version, or OK to overwrite with yours.",
    myWorkTitle: "My work", myWorkHint: "Everything assigned to you across all your boards.",
    showTitle: "What Kaki does for your group",
    showSplitT: "AI splits the brief", showSplitD: "Upload the assignment PDF — everyone gets their fair share of tasks.",
    showCheckT: "Check my work", showCheckD: "Submit your part — Kaki scores coverage and shows what's missing.",
    showRubricT: "Rubric marks", showRubricD: "Paste the marking rubric and get estimated marks per criterion.",
    showRadarT: "Free-rider radar", showRadarD: "See who's quiet or overdue, and nudge them kindly on WhatsApp.",
    showReportT: "Build final report", showReportD: "Merge everyone's parts into one .docx with a contribution table.",
    showLangT: "BM / EN", showLangD: "Bahasa Melayu or English — the whole app, toasts included.",
    tourSkip: "Skip", tourNext: "Next", tourDone: "Done ✓", replayTour: "Replay the board tour",
    tourT1: "Split the assignment", tourD1: "Upload the assignment PDF and Kaki breaks it into tasks shared fairly between your members.",
    tourT2: "Copy invite link", tourD2: "One link for the group chat — nobody needs an account to use the board.",
    tourT3: "Move your tasks", tourD3: "Tap Start when you begin a part, Mark done when you finish. Everyone sees it live.",
    tourT4: "Everything else", tourD4: "Daily updates, meetings, milestones, reports and more live in this menu.",
    tourT5: "Ask Kaki", tourD5: "This chat knows your board — ask who's behind, or what to do next.",
    myWorkPickName: "Tell GroupKaki your name and it will find your tasks on every board you've opened.",
    myWorkNamePh: "Your name (as it appears on your boards)", myWorkGo: "Find my tasks",
    myWorkFor: "Showing tasks for", myWorkChange: "Not you?", myWorkNone: "No open tasks assigned to you. Nice — go makan. 🍜",
    grpOverdue: "Overdue", grpToday: "Due today", grpThisWeek: "This week", grpLater: "Later",
    colReview: "Review", reviewToggleLbl: "Add a Review column (work goes Doing → Review → Done)",
    sendReview: "Send to review", approve: "Approve ✓", sendBack: "Return", sentReview: "Sent for review",
    reviewerLbl: "Reviewer", emptyReview: "Nothing waiting for review. Send work here from Doing.",
    viewWorkload: "Workload", effortLbl: "Effort", effortNone: "— none —", effort_S: "S · small (2h)", effort_M: "M · medium (4h)", effort_L: "L · large (8h)",
    linksTitle: "Attachments", linksNone: "No attachments yet. Paste a Google Drive, OneDrive or any link below.",
    linkTitlePh: "Title (optional)", linkAdd: "Add", linkBadUrl: "That doesn't look like a link — include https://",
    linkAdded: "Link attached", linkRemove: "Remove",
    notifInbox: "Notifications", notifInboxTitle: "Since you last looked", notifEmpty: "You're all caught up. 🎉",
    searchPh: "Search tasks, comments, notes… (Ctrl+K)", searching: "Searching…", searchNone: "Nothing found — try another word.",
    milestonesTitle: "Milestones", msHint: "Checkpoints like “Draft done”. Link tasks to them and track each one's progress.",
    auHead: "Automations", auNotifyDepLbl: "When a task is done, notify whoever was waiting on it",
    auFlagOverdueLbl: "When a task becomes overdue, flag it urgent and move it up",
    auMsCelebrateLbl: "When every task in a milestone is done, celebrate and notify the group",
    auDepNotifT: "You can start now", auDepNotifB: "was blocked and is now unblocked",
    auOverdueToast: "is overdue — auto-flagged urgent",
    timeTitle: "Track time", timeStart: "Start timer", timeStop: "Stop timer", timeStarted: "Timer started ⏱",
    timeStopped: "Stopped — logged", timeAddManual: "Add minutes", timeBadManual: "Enter minutes (1-480).",
    timeDoneTask: "This task is already done — reopen it to track time.", timeTotalLbl: "logged",
    naiImprove: "✨ Improve", naiShorten: "✂ Shorten", naiToBM: "🇲🇾 → BM", naiToEN: "🇬🇧 → EN", naiTasks: "📋 → Tasks",
    notesAITasks: "Selection loaded into the AI splitter — check and add.",
    dupBoard: "Duplicate board for next assignment", dupNamePrompt: "Name for the new board:",
    dupKeepProgress: "Keep the current progress (statuses, ticks)?\n\nOK = keep progress — Cancel = fresh board (everything To do)",
    dupDone: "Board duplicated 🎉",
    msNamePh: "e.g. Draft done", msAdd: "Add", msNone: "No milestones yet.", msNeedName: "Give the milestone a name.",
    msDelete: "Delete milestone", msLinkLbl: "Milestone:", msNone2: "— none —", msDone: "milestone done! 🎉",
    more: "More ▾", grpShare: "Share", grpTeam: "Team", grpFinish: "Finish",
  },
  bm: {
    guide: "Panduan", signIn: "Log masuk dengan Google", signOut: "Log keluar",
    heroTitle: "Berhenti kejar kumpulan anda di WhatsApp.", heroText: "Satu papan kongsi untuk seluruh tugasan. Bahagikan kerja, lihat siapa dah siap, dan hantar peringatan bila ada yang senyap.",
    ctaCreate: "Cipta papan", ctaBoards: "Buka papan saya",
    step1b: "Buat papan", step1s: "Namakan tugasan, masukkan tarikh akhir dan ahli kumpulan anda.",
    step2b: "Kongsi satu pautan", step2s: "Tampal dalam grup chat. Tak perlu pasang apa-apa.",
    step3b: "Tandakan bahagian anda", step3s: "Semua nampak kemajuan secara langsung, dan siapa lagi berhutang kerja.",
    myBoards: "Papan saya", signInHint: "Log masuk untuk simpan papan anda di semua peranti.",
    newBoard: "Papan baharu", labelName: "Nama tugasan", labelSubject: "Kod subjek", labelDue: "Tarikh akhir",
    labelMembers: "Ahli kumpulan", onePerLine: "satu nama setiap baris", createBoard: "Cipta papan",
    phName: "cth. Laporan IoT Rumah Pintar", addTaskPh: "Tambah tugasan, cth. Tulis Pengenalan Bahagian A",
    editBoard: "Edit papan", taskTitle: "Tajuk tugasan", whoDoing: "Siapa buat",
    copyInvite: "Salin pautan jemputan", myTasks: "Tugasan saya", dailyUpdate: "Kemas kini harian", splitFile: "Bahagikan fail tugasan",
    setupHead: "Mulakan kumpulan anda", hide: "Sembunyi",
    setup1b: "Tambah tugasan", setup1s: "Taip setiap bahagian tugasan dalam bar bawah dan pilih siapa buat.",
    setup2b: "Hantar pautan jemputan", setup2s: "Salin pautan dan tampal dalam grup WhatsApp anda.",
    setup3b: "Mulakan tugasan pertama", setup3s: "Tekan Mula pada bahagian anda supaya kumpulan nampak kerja bergerak.",
    add: "Tambah", colTodo: "Belum mula", colDoing: "Sedang buat", colDone: "Siap",
    whoDone: "Siapa dah siapkan bahagian", contribSummary: "Ringkasan sumbangan",
    alertAria: "Tatal ke tugasan pertama yang perlu perhatian",
    digestTitle: "Kemas kini harian untuk kumpulan", digestHint: "Salin ini dan hantar ke grup chat supaya semua tahu status terkini.",
    copy: "Salin", openWA: "Buka WhatsApp", close: "Tutup",
    contribTitle: "Ringkasan sumbangan", contribHint: "Untuk laporan penilaian rakan. Salin dan tampal dalam penghantaran anda.", copyText: "Salin sebagai teks",
    renameKeeps: "menukar nama kekal tugasan mereka", editHint: "Buang nama dan simpan: tugasan mereka jadi tanpa pemilik. Nama baharu menyertai papan.",
    cancel: "Batal", saveChanges: "Simpan perubahan",
    reSplitTitle: "Agih tugasan mereka kepada yang lain dengan AI", unassignInstead: "Biarkan tanpa pemilik", saveAssign: "Simpan agihan",
    aiTitle: "Bahagikan tugasan ini untuk kami",
    aiHint: "Muat naik soalan tugasan (PDF atau Word) dan GroupKaki akan bacanya, pecahkan menjadi tugasan dan agihkan secara adil antara ahli. Anda boleh semak semuanya sebelum tambah.",
    dropTitle: "Pilih fail tugasan", dropSub: "PDF, Word (.docx) atau teks · atau seret ke sini",
    pasteAlt: "Atau tampal teks sahaja", pastePh: "Tampal soalan, atau perbincangan WhatsApp kumpulan anda…",
    readSplit: "Baca dan bahagikan", addThese: "Tambah tugasan ini",
    g1h: "Satu papan untuk kumpulan anda", g1p: "Semua tugasan ada di sini: siapa buat, bila sempat, dan dah siap atau belum. Sesiapa ada pautan boleh lihat dan kemas kini.",
    g2h: "Gerakkan tugasan sendiri", g2p: "Cari tugasan dengan nama anda. Tekan Mula bila mula dan Tanda siap bila habis. Tekan nama untuk tukar pemilik tugasan.",
    g3h: "Lagi pilihan di •••", g3p: "Tukar tarikh akhir, hantar peringatan di WhatsApp, atau padam tugasan. Tugasan lewat bertukar merah supaya tak ada yang terlepas.",
    g4h: "Lihat siapa dah siap bahagian", g4p: "Bar di bawah mengisi apabila setiap orang habis. Log masuk dengan Google untuk simpan semua papan di setiap peranti.",
    skip: "Langkau", next: "Seterusnya", gotIt: "Faham",
    unassigned: "Tanpa pemilik", taskAdded: "Tugasan ditambah", markedDone: "Bagus, dah ditanda siap", movedDoing: "Dipindah ke Sedang buat", movedTodo: "Dipindah ke Belum mula",
    colStart: "Mula", colMarkDone: "Tanda siap", colReopen: "Buka semula", changeOwner: "Tukar pemilik", moreOptions: "Lagi pilihan",
    remindWA: "Ingatkan di WhatsApp", moveBack: "Pindah balik ke Belum mula", deleteTaskBtn: "Padam tugasan", overduePrefix: "Lewat",
    taskDeleted: "Tugasan dipadam", deleteTask: "Padam tugasan ini?", dueUpdated: "Tarikh akhir dikemas kini", ownerUpdated: "Pemilik dikemas kini",
    noTasksYet: "Belum ada tugasan", tasksDone: "tugasan siap",
    emptyTodo: "Belum ada apa-apa di sini — tambah tugasan pertama anda di bar atas, atau cuba templat semasa mencipta papan.",
    emptyTodoFiltered: "Tiada tugasan menunggu untuk ahli ini. Nyah-tanda “Tugasan saya” untuk lihat semua.",
    emptyDoing: "Sunyi di sini. Tekan Mula bila anda mula buat — kumpulan anda akan nampak ia bergerak.",
    emptyDone: "Belum ada yang siap. Bila tugasan habis, ia berada di sini dan bar di bawah akan penuh.",
    daysLeft: "hari lagi", dayLeft: "hari lagi", daysLate: "hari lewat", daysToSubmit: "hari untuk hantar", dayToSubmit: "hari untuk hantar",
    dueTodayLbl: "hantar hari ini", noBoards: "Belum ada papan. Cipta satu, atau buka pautan jemputan dari grup chat anda.", copyThisLink: "Salin pautan ini:",
    boardNotFound: "Kumpulan tidak dijumpai.", loadError: "Tidak dapat muat papan. Semak sambungan anda dan muat semula.",
    boardSaved: "Papan dikemas kini", boardSaveErr: "Tidak dapat simpan: ", saveErr: "Tidak dapat simpan perubahan itu. Cuba lagi.", moveErr: "Tidak dapat pindahkan tugasan itu. Cuba lagi.", delErr: "Tidak dapat padam tugasan itu. Cuba lagi.",
    tasksReassigned: "Tugasan diagih semula", splitAdded: "tugasan ditambah dan diagihkan",
    digestGreet: "Eh korang, kemas kini untuk", digestOverdue: "Lewat", digestDueToday: "Hantar hari ini", digestDueTomorrow: "Hantar esok",
    digestWorking: "Sedang dikerjakan sekarang", digestProgress: "Kemajuan", digestDone: "siap", digestKeep: "teruskan usaha",
    digestCopied: "Ringkasan disalin ke papan klip", digestAsk: "Meminta AI agihkan tugasan secara adil…",
    aiShared: "AI dah agihkan tugasan. Tukar mana-mana pemilik di bawah, kemudian simpan.",
    aiFallback: "AI tak dapat agih semula — diagihkan sama rata. Tukar mana-mana tugasan di bawah jika mahu.",
    whichYou: "Yang mana satu anda?", pickHint: "Pilih nama anda untuk lihat tugasan anda sahaja.", showing: "Paparan: ",
    myTasksCopied: "Ringkasan disalin ke papan klip", myTasksTitle: "Ringkasan sumbangan",
    reminderMsg: "Eh {who}, semakan cepat untuk {group} 🙏", reminderCan: "Boleh kemas kini di papan bila dah siap?",
    needName: "Beri papan ini nama dan sekurang-kurangnya satu ahli.", saving: "Menyimpan…",
    removedAskAI: "akan dibuang dari papan.", unfinished: "tugasan belum siap masih milik mereka.",
    okAISplit: "OK = agih tugasan mereka kepada yang lain dengan AI", cancelUnassign: "Batal = buang dan biarkan tugasan tanpa pemilik",
    overdueTasks: "lewat", dueToday: "hantar hari ini", dueTomorrow: "hantar esok", taskS: "tugasan", tasks: "tugasan",
    noMembers: "Tiada ahli.", noFinished: "Belum ada tugasan yang siap.",
    aiStatusNo: "Tiada tugasan dijumpai. Cuba tampal teksnya.", aiStatusShared: "tugasan, diagihkan antara", membersWord: "ahli. Tukar apa-apa, kemudian tambah.",
    aiNeedFile: "Muat naik fail tugasan atau tampal teksnya dahulu.", aiReading: "Membaca tugasan dan membahagikan kerja…",
    readingFile: "Membaca", aiNoText: "Tak jumpa teks dalam fail ini. Jika PDF imbasan, tampal teksnya sahaja.",
    aiWords: "patah kata dibaca · tekan Baca dan bahagikan", aiError: "AI tak dapat baca. Cuba lagi sebentar.",
    boardSetupDone: "Papan dah sedia sepenuhnya 🎉", inviteCopied: "Pautan jemputan disalin. Tampal dalam grup chat anda.",
    kakiTitle: "Tanya Kaki", kakiHello: "Hai! Saya Kaki 👋 Tanya apa-apa tentang papan ini.", kakiAskPh: "Tanya Kaki apa-apa…", kakiSend: "Hantar",
    kakiErr: "Kaki tak dapat jawab sekarang. Cuba lagi.", kakiChip1: "Apa patut saya buat seterusnya?", kakiChip2: "Siapa lagi ketinggalan?", kakiChip3: "Apa perlu hantar minggu ini?",
    checkMyWork: "Semak kerja saya", checkTitle: "Semak kerja saya",
    checkDropTitle: "Pilih bahagian anda (PDF, Word atau teks)", checkDropSub: "PDF, Word (.docx) atau teks · atau seret ke sini",
    checkPasteAlt: "Tiada soalan tugasan disimpan — tampal kehendak tugasan di sini", checkBriefPh: "Tampal kehendak tugasan / rubrik pemarkahan…",
    checkGo: "Semak dengan tugasan", checkNeedWork: "Muat naik bahagian anda dahulu (atau sekurang-kurangnya 40 aksara teks).",
    checkReading: "Membaca kerja anda dan menyemak dengan tugasan…", checkScoreLbl: "skor liputan",
    checkCovered: "Dah lengkap", checkMissing: "Masih kurang", checkTips: "Cara untuk baik pulih", checkSaved: "Semakan disimpan pada tugasan",
    teamHealth: "Kesihatan pasukan", healthHint: "Siapa aktif, dan siapa perlu diingatkan.", healthFlag: "Perlu perhatian",
    lastActive: "Aktiviti terakhir", never: "tidak pernah", today: "hari ini", yesterday: "semalam", daysAgo: "hari lalu",
    inactive: "tidak aktif", days: "hari", nudgeBtn: "Ingatkan", nudgeTitle: "Ingatkan", nudgeWriting: "Meminta Kaki tulis mesej mesra…",
    nudgeFirmer: "Tulis yang lebih tegas", nudgeSend: "Buka WhatsApp",
    saveAsPart: "Simpan sebagai bahagian saya", partSaved: "Bahagian anda disimpan untuk laporan akhir",
    buildReport: "Bina laporan akhir", reportHint: "Pilih dan susun bahagian yang disimpan, kemudian muat turun satu .docx lengkap.",
    reportSmoothLbl: "Biar AI haluskan peralihan", reportDownload: "Muat turun .docx", reportNone: "Belum ada bahagian disimpan. Guna 'Semak kerja saya' → 'Simpan sebagai bahagian saya' dahulu.",
    reportPickOne: "Tanda sekurang-kurangnya satu bahagian.", reportBuilding: "Membina dokumen…",
    reportSmoothFail: "Peralihan AI dilangkau (laporan tetap dibina).", reportDone: "Laporan dimuat turun",
    rpEmptyTitle: "Belum ada bahagian disimpan",
    rpEmptyStep1: "1. Buka satu tugasan dan guna “Semak kerja saya” untuk muat naik bahagian anda.",
    rpEmptyStep2: "2. Tekan “Simpan sebagai bahagian saya” — kemudian kembali sini dan bina .docx akhir.",
    rpEmptyGo: "Mula langkah 1 pada satu tugasan",
    reportContents: "Kandungan", reportAppendix: "Lampiran: Sumbangan", due: "Tarikh akhir",
    reportColMember: "Ahli", reportColTasks: "Tugasan diberi", reportColDone: "Tugasan siap",
    installApp: "Pasang aplikasi", installDone: "GroupKaki dipasang 🎉",
    labelTemplate: "Mula dengan templat", tplBlank: "Papan kosong — saya tambah tugasan sendiri",
    cfFileLbl: "Fail tugasan (pilihan)", cfDropTitle: "Seret soalan tugasan ke sini",
    cfDropSub: "PDF, Word (.docx) atau teks — AI bahagikannya kepada tugasan untuk semua",
    cfReadingMeta: "Membaca soalan… (nama, kod subjek, tarikh akhir diisi di bawah)", cfFileReady: "Sedia — medan di bawah diisi dari soalan; sunting ikut suka",
    cfTemplateLink: "Tiada fail? Mula dengan templat", cfFromCreate: "Soalan tugasan (dimuat naik)",
    cfSplitting: "bahagikan kepada tugasan…",
    tplReport: "Laporan bertulis", tplSlides: "Persembahan + slaid", tplLab: "Laporan makmal", tplCase: "Kajian kes", tplCode: "Projek pengaturcaraan",
    recentActivity: "Aktiviti terkini", actEmpty: "Belum ada apa-apa. Perkara yang kumpulan anda buat akan muncul di sini.",
    allDoneText: "Semua dah siap — hantar dan pergi makan.",
    act_created: 'tambah "{task}"', act_moved: 'pindah "{task}"', act_done: 'siapkan "{task}" 🎉', act_reopened: 'buka semula "{task}"',
    act_assigned: 'agih semula "{task}"', act_checked: 'semak "{task}" ({score}/100)', act_deleted: "padam satu tugasan", someone: "Seseorang",
    reSplitAsking: "Meminta AI agihkan tugasan secara adil…",
    breakItDown: "Pecahkan langkah", checklistOpen: "Senarai semak", checklistAsking: "Meminta AI untuk langkah-langkah kecil…",
    checklistReady: "Senarai semak ditambah pada tugasan", checklistNone: "Belum ada senarai semak.",
    checklistAllDone: "Semua langkah siap — bagus!", checklistRedo: "Minta AI lagi",
    planMeeting: "Rancang mesyuarat", meetTitle: "Rancang mesyuarat",
    meetHint: "Tekan masa anda lapang untuk 7 hari akan datang. Semua buat sama, dan Kaki cari masa yang sesuai.",
    meetYou: "Anda ialah:", metSaved: "simpan", meetSave: "Simpan masa saya", meetSaved: "Masa anda disimpan",
    slot_morning: "Pagi", slot_afternoon: "Tengah hari", slot_evening: "Petang/Malam",
    meetFree: "lapang", meetNoOverlap: "Belum ada yang simpan masa lapang. Jadilah yang pertama!",
    meetPickName: "Pilih nama anda dahulu (Tugasan saya), kemudian rancang mesyuarat.", meetPropose: "Cadang di WhatsApp",
    meetProposeL1: "Dicadangkan", meetProposeMiss: "tak dapat hadir", meetAddCal: "Tambah ke kalendar",
    icsExport: "Tambah tarikh akhir ke kalendar", icsNone: "Belum ada tarikh akhir tugasan untuk dieksport.", icsDone: "Fail kalendar dimuat turun: ",
    viewShare: "Kongsi pautan lihat-sahaja", viewShareCopied: "Pautan lihat-sahaja disalin — hantar kepada pensyarah anda.", viewBadge: "Lihat sahaja",
    darkMode: "Mod gelap", lightMode: "Mod cerah",
    ctaDemo: "Cuba papan demo", demoBuilding: "Membina demo…", loadingBoard: "Memuatkan papan…",
    loadStuck: "Tak dapat muat — ketik untuk cuba semula",
    rubricTitle: "Semak markah dengan rubrik dahulu", rubricDropTitle: "Muat naik rubrik pemarkahan",
    rubricDropSub: "PDF, Word (.docx) atau teks · atau seret ke sini", rubricPastePh: "…atau tampal rubrik di sini",
    rubricGo: "Semak dengan rubrik", rubricNeed: "Muat naik atau tampal rubrik dahulu.",
    rubricNeedReport: "Tiada bahagian disimpan untuk disemak — simpan bahagian melalui 'Semak kerja saya' dahulu.",
    rubricMarking: "Menanda laporan anda dengan rubrik…", rubricDone: "Semakan rubrik selesai",
    notifToggle: "Aktifkan peringatan", notifOnLbl: "Peringatan aktif", notifOff: "Peringatan off",
    notifGranted: "Peringatan aktif — anda akan diingatkan di sini.", notifDenied: "Pemberitahuan disekat dalam tetapan pelayar anda.",
    notifUnsupported: "Pelayar ini tidak menyokong pemberitahuan.",
    notifDueSoonT: "Hantar esok", notifDueSoonB: "hantar esok — mulakan hari ini!",
    notifOverdueT: "Tugasan lewat", notifOverdueB: "sudah lewat. Kumpulan menunggu.",
    notifMovedT: "Tugasan anda bergerak", notifMovedB: "dipindah ke Sedang buat.",
    notifRemindT: "Peringatan", notifRemindB: "Peringatan yang anda simpan",
    remindMe: "Ingatkan saya", remindWhenLbl: "Ingatkan saya pada", remindBadTime: "Pilih masa pada masa hadapan.",
    remindSetBtn: "Tetapkan peringatan", rp1h: "Dalam 1 jam", rptonight: "Malam ini 9 malam", rptomorrow: "Esok 9 pagi",
    remindSet: "OK — saya akan ingatkan anda ketika itu.",
    moveUp: "Naikkan", moveDown: "Turunkan", taskCardHint: "Kad tugasan", skipToBoard: "Langkau ke papan",
    simTitle: "Semak bahagian tak bertindih (risiko plagiarisme)", simHint: "Bandingkan bahagian yang disimpan antara satu sama lain dan tandakan seksyen yang terlalu serupa — kesan sebelum pensyarah.",
    simGo: "Jalankan semakan bertindih", simNeedTwo: "Pilih sekurang-kurangnya dua bahagian untuk dibandingkan.", simRunning: "Membandingkan bahagian…",
    simExplain: "Kesamaan antara setiap pasangan bahagian. Bawah 12% adalah biasa; 25% ke bermakna bertindih sebenar.",
    simHigh: "terlalu serupa", simWarn: "Perhatian — sesetengah bahagian bertindih banyak. Tulis semula sebelum hantar.",
    imStuck: "Saya terkandas", stuckTitle: "Saya terkandas 🤫",
    stuckHint: "Beritahu kumpulan secara peribadi — tiada siapa tahu siapa hantar ini. Mereka hanya akan diberi tahu ada yang perlukan bantuan.",
    stuckWhich: "Tugasan mana?", stuckNoteLbl: "Ada apa-apa nak tambah? (pilihan)", stuckNotePh: "cth. tak tahu nak mula macam mana, perlukan set data…",
    stuckSend: "Hantar tanpa nama", stuckNeedTask: "Pilih tugasan yang anda terkandas.",
    stuckSent: "Dihantar — kumpulan telah ditanda secara tanpa nama.", stuckBanner: "Ada seseorang terkandas dan perlukan bantuan",
    stuckHelp: "Tawarkan bantuan di WhatsApp", stuckResolveT: "Tanda sebagai telah dibantu",
    minutesTitle: "Minit → tugasan", minutesHint: "Tampal apa yang kumpulan anda sepakati dalam mesyuarat atau WhatsApp. Kaki tukarkan keputusan kepada kemas kini papan yang boleh anda semak dahulu.",
    minutesPh: "Tampal minit mesyuarat atau perbincangan WhatsApp…", minutesGo: "Baca minit", minutesNeed: "Tampal minit dahulu.",
    minutesReading: "Membaca minit dan mencari keputusan…", minutesNone: "Tiada keputusan dijumpai yang mengubah papan.",
    minutesApply: "Terapkan kemas kini", minutesApplied: "Papan dikemas kini dari minit",
    commentsTitle: "Komen", commentPh: "Tulis komen… guna @nama untuk sebut seseorang", commentSend: "Hantar",
    noComments: "Belum ada komen — mulakan perbincangan di sini.", mentionedYou: "Anda disebut dalam satu komen!",
    priority: "Keutamaan", prio_urgent: "Segera", prio_high: "Tinggi", prio_normal: "Biasa", prio_low: "Rendah",
    prioUrgent: "Segera", prioHigh: "Tinggi", prioNormal: "Biasa", prioLow: "Rendah",
    tagsLbl: "Tag:", tag_report: "laporan", tag_slides: "slaid", tag_research: "kajian", tag_coding: "pengaturcaraan", tag_other: "lain",
    tagReport: "laporan", tagSlides: "slaid", tagResearch: "kajian", tagCoding: "pengaturcaraan", tagOther: "lain",
    tagsUpdated: "Tag dikemas kini",
    allPriorities: "Semua keutamaan", allTags: "Semua tag", allMembers: "Semua ahli", filterClear: "Kosongkan",
    emptyFiltered: "Tiada tugasan sepadan dengan penapis ini.",
    viewBoard: "Papan", viewList: "Senarai", viewCalendar: "Kalendar", viewTimeline: "Garis masa",
    thTitle: "Tugasan", thOwner: "Pemilik", thStatus: "Status",
    waitingOn: "Menunggu…", waitingOnShort: "menunggu", depsHint: "Tugasan ini kekal Disekat sehingga tugasan yang ditunggu selesai.",
    depsPick: "Menunggu pada", depsNone: "— tiada (tidak disekat) —", depsCycle: "Itu akan mencipta tunggu membulat — pilih tugasan lain.",
    depsSaved: "Kebergantungan disimpan", blockedToast: "Tugasan ini disekat — siapkan apa yang ditunggu dahulu.",
    clAddPh: "Tambah subtugasan, cth. Cari 3 rujukan", clAddBtn: "Tambah",
    notesTitle: "Nota kumpulan", notesHint2: "rujukan, idea, pautan", notesEmpty: "Belum ada nota — tambah rujukan, idea dan pautan di sini.",
    notesEdit: "Sunting", notesDone: "Selesai", notesPh: "Nota kongsi… **tebal** # tajuk - senarai [pautan](https://…)",
    notesSavedHint: "simpan secara automatik semasa anda menaip",
    weeklyBtn: "Apa berlaku minggu ini?", weeklyTitle: "Apa berlaku minggu ini?", weeklyReading: "Membaca aktiviti minggu ini…",
    weeklyDoneL: "Siap minggu ini", weeklyProgL: "Kemajuan", weeklyRiskL: "Risiko", weeklyNextL: "Langkah seterusnya",
    notesConflict: "Seseorang mengubah nota semasa anda menyunting. Batal dan buka semula untuk lihat versi mereka, atau OK untuk tulis ganti dengan versi anda.",
    myWorkTitle: "Kerja saya", myWorkHint: "Semua yang diberikan kepada anda merentas semua papan anda.",
    showTitle: "Apa Kaki buat untuk kumpulan anda",
    showSplitT: "AI bahagikan soalan", showSplitD: "Muat naik PDF tugasan — semua dapat bahagian adil.",
    showCheckT: "Semak kerja saya", showCheckD: "Hantar bahagian anda — Kaki beri skor liputan dan tunjuk yang kurang.",
    showRubricT: "Markah rubrik", showRubricD: "Tampal rubrik pemarkahan dan dapat anggaran markah setiap kriteria.",
    showRadarT: "Radar penumpang", showRadarD: "Nampak siapa senyap atau lewat, dan ingatkan mereka di WhatsApp.",
    showReportT: "Bina laporan akhir", showReportD: "Gabung bahagian semua orang menjadi satu .docx dengan jadual sumbangan.",
    showLangT: "BM / EN", showLangD: "Bahasa Melayu atau Inggeris — seluruh aplikasi, termasuk toast.",
    tourSkip: "Langkau", tourNext: "Seterusnya", tourDone: "Siap ✓", replayTour: "Main semula lawatan papan",
    tourT1: "Bahagikan tugasan", tourD1: "Muat naik PDF tugasan dan Kaki pecahkannya kepada tugasan yang diagih adil antara ahli anda.",
    tourT2: "Salin pautan jemputan", tourD2: "Satu pautan untuk grup chat — tiada siapa perlukan akaun untuk guna papan.",
    tourT3: "Gerakkan tugasan anda", tourD3: "Tekan Mula bila anda mula bahagian, Tanda siap bila habis. Semua nampak secara langsung.",
    tourT4: "Semua yang lain", tourD4: "Kemas kini harian, mesyuarat, tonggak, laporan dan banyak lagi ada di menu ini.",
    tourT5: "Tanya Kaki", tourD5: "Chat ini tahu papan anda — tanya siapa ketinggalan, atau apa buat seterusnya.",
    myWorkPickName: "Beritahu GroupKaki nama anda dan ia akan cari tugasan anda di setiap papan yang anda buka.",
    myWorkNamePh: "Nama anda (seperti pada papan anda)", myWorkGo: "Cari tugasan saya",
    myWorkFor: "Menunjukkan tugasan untuk", myWorkChange: "Bukan anda?", myWorkNone: "Tiada tugasan terbuka untuk anda. Bagus — pergi makan. 🍜",
    grpOverdue: "Lewat", grpToday: "Hari ini", grpThisWeek: "Minggu ini", grpLater: "Kemudian",
    colReview: "Semakan", reviewToggleLbl: "Tambah lajur Semakan (kerja pergi Sedang buat → Semakan → Siap)",
    sendReview: "Hantar semak", approve: "Luluskan ✓", sendBack: "Pulangkan", sentReview: "Dihantar untuk semakan",
    reviewerLbl: "Pemeriksa", emptyReview: "Tiada yang menunggu semakan. Hantar kerja di sini dari Sedang buat.",
    viewWorkload: "Beban kerja", effortLbl: "Usaha", effortNone: "— tiada —", effort_S: "S · kecil (2j)", effort_M: "M · sederhana (4j)", effort_L: "L · besar (8j)",
    linksTitle: "Lampiran", linksNone: "Belum ada lampiran. Tampal pautan Google Drive, OneDrive atau apa-apa di bawah.",
    linkTitlePh: "Tajuk (pilihan)", linkAdd: "Tambah", linkBadUrl: "Itu nampak bukan pautan — sertakan https://",
    linkAdded: "Pautan dilampirkan", linkRemove: "Buang",
    notifInbox: "Pemberitahuan", notifInboxTitle: "Sejak anda lihat terakhir", notifEmpty: "Semua sudah dibaca. 🎉",
    searchPh: "Cari tugasan, komen, nota… (Ctrl+K)", searching: "Mencari…", searchNone: "Tiada jumpa — cuba perkataan lain.",
    milestonesTitle: "Tonggak", msHint: "Titik semak seperti “Draf siap”. Pautkan tugasan dan jejak kemajuan setiap satu.",
    auHead: "Automasi", auNotifyDepLbl: "Bila tugasan siap, maklumkan sesiapa yang menunggu ia",
    auFlagOverdueLbl: "Bila tugasan lewat, tandakan segera dan naikkan ke atas",
    auMsCelebrateLbl: "Bila semua tugasan dalam tonggak siap, raikan dan maklumkan kumpulan",
    auDepNotifT: "Anda boleh mula sekarang", auDepNotifB: "dah disekat dan kini dibuka",
    auOverdueToast: "sudah lewat — ditanda segera secara automatik",
    timeTitle: "Jejak masa", timeStart: "Mula pemasa", timeStop: "Hentikan pemasa", timeStarted: "Pemasa bermula ⏱",
    timeStopped: "Berhenti — direkodkan", timeAddManual: "Tambah minit", timeBadManual: "Masukkan minit (1-480).",
    timeDoneTask: "Tugasan ini dah siap — buka semula untuk jejak masa.", timeTotalLbl: "direkodkan",
    naiImprove: "✨ Baik pulih", naiShorten: "✂ Ringkaskan", naiToBM: "🇲🇾 → BM", naiToEN: "🇬🇧 → EN", naiTasks: "📋 → Tugasan",
    notesAITasks: "Pilihan dimuatkan ke pembahagi AI — semak dan tambah.",
    dupBoard: "Pendahkan papan untuk tugasan seterusnya", dupNamePrompt: "Nama papan baharu:",
    dupKeepProgress: "Kekalkan kemajuan semasa (status, tanda)?\n\nOK = kekal — Batal = papan baharu (semua Belum mula)",
    dupDone: "Papan diduplikasi 🎉",
    msNamePh: "cth. Draf siap", msAdd: "Tambah", msNone: "Belum ada tonggak.", msNeedName: "Beri tonggak ini nama.",
    msDelete: "Padam tonggak", msLinkLbl: "Tonggak:", msNone2: "— tiada —", msDone: "tonggak siap! 🎉",
    more: "Lagi ▾", grpShare: "Kongsi", grpTeam: "Pasukan", grpFinish: "Siapkan",
  },
};
let lang = lsGet("gk_lang") === "bm" ? "bm" : "en";
const t = (k, vars) => {
  let s = STR[lang][k] ?? STR.en[k] ?? k;
  if (vars) for (const [name, val] of Object.entries(vars)) s = s.replaceAll("{" + name + "}", String(val ?? ""));
  return s;
};
function applyLang() {
  document.documentElement.lang = lang === "bm" ? "ms" : "en";
  document.querySelectorAll("[data-i18n]").forEach((el) => { const v = STR[lang][el.dataset.i18n]; if (v !== undefined) el.textContent = v; });
  document.querySelectorAll("[data-i18n-ph]").forEach((el) => { const v = STR[lang][el.dataset.i18nPh]; if (v !== undefined) el.placeholder = v; });
  document.querySelectorAll("[data-i18n-aria]").forEach((el) => { const v = STR[lang][el.dataset.i18nAria]; if (v !== undefined) el.setAttribute("aria-label", v); });
  if (typeof applyButtonIcons === "function") applyButtonIcons(); // re-apply icons after textContent resets them
  const btn = $("#langLbl"); if (btn) btn.textContent = lang === "bm" ? "EN" : "BM";
  $("#gNext").textContent = gIdx === document.querySelectorAll(".gSlide").length - 1 ? t("gotIt") : t("next");
}
function setLang(l) {
  lang = l; lsSet("gk_lang", l); applyLang();
  if (groupId) { render(); renderAiPreview(); updateMyTasksBtn(); renderActivity(); applyFiltersUI(); }
  else showMyBoards();
}

// ---------- My boards (saved to your Google account, or this device if signed out) ----------
const KEY = "gk_boards";
const localBoards = () => { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; } };
const saveLocal = (list) => { try { localStorage.setItem(KEY, JSON.stringify(list.slice(0, 30))); } catch {} };
const userBoards = () => collection(fdb, "users", user.uid, "boards");

async function rememberBoard(id, name, subject, due) {
  const entry = { id, name, subject: subject || "", due: due || "", seen: Date.now() };
  saveLocal([entry, ...localBoards().filter((b) => b.id !== id)]);
  if (user) { try { await setDoc(doc(userBoards(), id), entry); } catch (e) { console.warn(e); } }
}
async function forgetBoard(id) {
  saveLocal(localBoards().filter((b) => b.id !== id));
  if (user) { try { await deleteDoc(doc(userBoards(), id)); } catch (e) { console.warn(e); } }
  showMyBoards();
}
async function getMyBoards() {
  if (!user) return localBoards();
  try {
    const snap = await getDocs(userBoards());
    return snap.docs.map((d) => d.data()).sort((a, b) => b.seen - a.seen);
  } catch (e) { console.warn(e); return localBoards(); }
}
async function showMyBoards() {
  if (!$("#boardList")) return;
  const list = await getMyBoards();
  $("#signInHint").classList.toggle("hidden", !!user);
  $("#boardList").innerHTML = list.length ? list.map((b) => {
    const d = b.due ? daysUntil(b.due) : null;
    const when = d === null ? "" : d < 0 ? `${-d} ${t("daysLate")}` : d === 0 ? t("dueTodayLbl") : `${d} ${d === 1 ? t("dayLeft") : t("daysLeft")}`;
    return `<div class="boardItem">
      <a href="?g=${encodeURIComponent(b.id)}"><span class="bIcon ${colorOf(b.id)}">${esc((b.subject || b.name || "?").slice(0, 2).toUpperCase())}</span><span class="bText"><b>${esc(b.name)}</b><small>${esc(b.subject)}</small></span></a>
      <span class="when ${d !== null && d < 3 ? "urgent" : ""}">${when}</span>
      <button class="ghost forget" data-forget="${esc(b.id)}" title="Remove from my list" aria-label="Remove from my list">✕</button>
    </div>`;
  }).join("") : `<div class="empty">${t("noBoards")}</div>`;
}

// ---------- My work dashboard (all boards, home page) ----------
async function detectMyName(boards) {
  const first = (s) => String(s || "").trim().split(/\s+/)[0]?.toLowerCase();
  const googleName = (user?.displayName || "").trim();
  const candidates = [];
  if (googleName) candidates.push({ name: googleName.toLowerCase(), first: first(googleName) });
  // students often go by their email handle — try it as a secondary candidate
  const emailHandle = (user?.email || "").split("@")[0];
  if (emailHandle) candidates.push({ name: emailHandle.toLowerCase(), first: first(emailHandle) });
  // My-tasks picks across boards: "gk_me_<id>" stores the member id; resolve it to a name
  for (const b of boards.slice(0, 6)) {
    const picked = lsGet("gk_me_" + b.id);
    if (!picked) continue;
    try {
      const ms = await getDocs(query(collection(fdb, "groups", b.id, "members")));
      const m = ms.docs.map((d) => ({ id: d.id, ...d.data() })).find((x) => x.id === picked);
      if (m?.name) candidates.push({ name: m.name.toLowerCase(), first: first(m.name), exact: m.name });
    } catch {}
  }
  if (!candidates.length) return null;
  // match against every board's members (first names count — "Eugine Tan" vs "Eugine")
  for (const b of boards.slice(0, 12)) {
    try {
      const ms = await getDocs(query(collection(fdb, "groups", b.id, "members")));
      for (const d of ms.docs) {
        const name = String(d.data().name || "").trim();
        const low = name.toLowerCase();
        for (const c of candidates) {
          if (low === c.name || (c.first && first(name) === c.first && c.first.length >= 3)) {
            return c.exact || name;
          }
        }
      }
    } catch {}
  }
  return null;
}
// ---------- My work dashboard (all boards, home page) ----------
async function renderMyWork() {
  const wrap = $("#myWorkGroups");
  if (!wrap || groupId) return;
  $("#myWork").classList.remove("hidden");
  let identity = lsGet("gk_mywork_name");
  const boards = await getMyBoards();
  // Auto-detect: no stored name yet — try the Google display name first, then the
  // member I picked under My tasks on any remembered board. Only ask if neither matches.
  if (!identity) {
    // wait for the lazy auth module: the Google display name is the strongest signal
    // and `user` is null until it finishes loading
    await authReady.catch(() => {});
    identity = await detectMyName(boards);
    if (identity) lsSet("gk_mywork_name", identity);
  }
  if (!identity) {
    wrap.innerHTML = `<div class="myWorkSetup">
      <p class="hint">${t("myWorkPickName")}</p>
      <div class="myWorkRow"><input id="myWorkName" placeholder="${t("myWorkNamePh")}" /><button id="myWorkGo" class="small" type="button">${t("myWorkGo")}</button></div>
    </div>`;
    $("#myWorkGo").onclick = async () => {
      const v = $("#myWorkName").value.trim();
      if (!v) return;
      lsSet("gk_mywork_name", v);
      await renderMyWork();
    };
    return;
  }
  const buckets = { overdue: [], today: [], week: [], later: [] };
  for (const b of boards.slice(0, 12)) {
    try {
      const [ts, ms] = await Promise.all([
        getDocs(query(collection(fdb, "groups", b.id, "tasks"))),
        getDocs(query(collection(fdb, "groups", b.id, "members"))),
      ]);
      const myId = ms.docs.map((d) => ({ id: d.id, ...d.data() })).find((m) => m.name.toLowerCase() === identity.toLowerCase())?.id;
      if (!myId) continue;
      ts.forEach((d) => {
        const tk = { id: d.id, ...d.data() };
        if (tk.status === "done" || tk.owner_id !== myId) return;
        const days = tk.deadline ? daysUntil(tk.deadline) : null;
        const item = { board: b, tk };
        if (days === null || days > 14) buckets.later.push(item);
        else if (days < 0) buckets.overdue.push(item);
        else if (days === 0) buckets.today.push(item);
        else if (days <= 7) buckets.week.push(item);
        else buckets.later.push(item);
      });
    } catch { continue; }
  }
  const order = [["overdue", "grpOverdue", "danger"], ["today", "grpToday", "warn"], ["week", "grpThisWeek", "blue"], ["later", "grpLater", ""]];
  wrap.innerHTML = `<p class="hint mwIdentity">${t("myWorkFor")} <b>${esc(identity)}</b> · <button id="myWorkChange" class="ghost small" type="button">${t("myWorkChange")}</button></p>` +
    order.map(([key, lbl, cls]) => {
      const items = buckets[key];
      if (!items.length) return "";
      return `<div class="mwGroup ${cls}">
        <h3>${t(lbl)} <span class="mwCount">${items.length}</span></h3>
        ${items.map(({ board, tk }) => `<a class="mwItem" href="?g=${encodeURIComponent(board.id)}">
          <span class="mwBoard">${esc(board.name)}</span>
          <span class="mwTitle">${esc(tk.title)}</span>
          ${tk.deadline ? `<span class="mwDue">${fmtDate(tk.deadline)}</span>` : ""}
        </a>`).join("")}
      </div>`;
    }).join("") || `<div class="empty">${t("myWorkNone")}</div>`;
  $("#myWorkChange")?.addEventListener("click", async () => { lsSet("gk_mywork_name", ""); await renderMyWork(); });
}

// ---------- Google sign-in (auth SDK loads on first use) ----------
async function doSignIn() {
  const mod = await authReady;
  const provider = new mod.GoogleAuthProvider();
  try { await mod.signInWithPopup(realAuth, provider); }
  catch (e) {
    if (["auth/popup-blocked", "auth/operation-not-supported-in-this-environment"].includes(e.code)) mod.signInWithRedirect(realAuth, provider);
    else if (e.code !== "auth/popup-closed-by-user" && e.code !== "auth/cancelled-popup-request") alert(e.message);
  }
}
const doSignOut = async () => { const mod = await authReady; mod.signOut(realAuth); };

// ---------- Demo board ----------
async function createDemoBoard() {
  const btn = $("#demoBtn");
  btn.disabled = true; btn.textContent = t("demoBuilding");
  try {
    const due = new Date(today()); due.setDate(due.getDate() + 9);
    const dueISO = [due.getFullYear(), String(due.getMonth() + 1).padStart(2, "0"), String(due.getDate()).padStart(2, "0")].join("-");
    const past = new Date(today()); past.setDate(past.getDate() - 2);
    const pastISO = [past.getFullYear(), String(past.getMonth() + 1).padStart(2, "0"), String(past.getDate()).padStart(2, "0")].join("-");
    const soon = new Date(today()); soon.setDate(soon.getDate() + 1);
    const soonISO = [soon.getFullYear(), String(soon.getMonth() + 1).padStart(2, "0"), String(soon.getDate()).padStart(2, "0")].join("-");
    const brief = "Demo assignment: UCCG1003 group project. Prepare a 4000-word report on IoT smart homes: introduction, literature review, system design, implementation plan, and conclusion, plus references in APA style. Include a 10-minute slide deck for the presentation. Marks: Intro 10, Literature 20, Design 30, Implementation 30, Conclusion 10.";
    const g = await addDoc(collection(fdb, "groups"), { name: "IoT Smart Home Report (demo)", subject: "UCCG1003", due_date: dueISO, created_at: now(), brief_text: brief });
    const b = writeBatch(fdb);
    const memberIds = ["eugine", "meiling", "amirah"].map(() => doc(col(g.id, "members")).id);
    [["Eugine", 0], ["Mei Ling", 1], ["Amirah", 2]].forEach(([name, i]) => b.set(doc(fdb, "groups", g.id, "members", memberIds[i]), { name, order: i }));
    const T = (i) => new Date(Date.now() - 86400000 + i * 1000).toISOString();
    const tasks = [
      { title: "Write Part A: Introduction (10m)", owner: 0, deadline: dueISO, status: "done", check_score: 78, checked_at: T(1), checklist: [{ text: "Read the brief", done: true }, { text: "Draft the outline", done: true }, { text: "Write 400 words", done: true }] },
      { title: "Literature review: 5 papers (20m)", owner: 1, deadline: soonISO, status: "doing", checklist: [{ text: "Find papers on IEEE", done: true }, { text: "Summarise each paper", done: false }, { text: "Write the review", done: false }] },
      { title: "Part C: System design (30m)", owner: 2, deadline: dueISO, status: "todo" },
      { title: "Part D: Implementation plan (30m)", owner: 1, deadline: pastISO, status: "todo" },
      { title: "Conclusion + references (10m)", owner: 0, deadline: dueISO, status: "todo" },
      { title: "Slides for presentation", owner: 2, deadline: dueISO, status: "todo" },
    ];
    tasks.forEach((task, i) => b.set(doc(col(g.id, "tasks")), {
      title: task.title, owner_id: memberIds[task.owner] || null, deadline: task.deadline, status: task.status,
      created_at: T(i), updated_at: serverTimestamp(), updated_by: memberIds[task.owner] || null,
      ...(task.check_score != null ? { check_score: task.check_score, checked_at: task.checked_at } : {}),
      ...(task.checklist ? { checklist: task.checklist } : {}),
    }));
    await b.commit();
    await rememberBoard(g.id, "IoT Smart Home Report (demo)", "UCCG1003", dueISO);
    location.href = `?g=${g.id}`;
  } catch (err) { alert(err.message); btn.disabled = false; btn.textContent = t("ctaDemo"); }
}

// ---------- Create group ----------
// Task templates for common Malaysian uni assignments. {title, weight} — weight guides deadline spacing.
const TEMPLATES = {
  report: [
    { title: "Read the brief and agree on the structure" },
    { title: "Research + references (Part A)" },
    { title: "Write Part A: Introduction" },
    { title: "Write Part B: Main body" },
    { title: "Write Part C: Analysis / discussion" },
    { title: "Write conclusion and references (APA style)" },
    { title: "Format the report (cover page, page numbers, TOC)" },
    { title: "Proofread everything" },
  ],
  slides: [
    { title: "Brainstorm the storyline and split sections" },
    { title: "Research the topic" },
    { title: "Make slides: Introduction" },
    { title: "Make slides: Content sections" },
    { title: "Make slides: Conclusion + references" },
    { title: "Design pass: visuals, fonts, alignment" },
    { title: "Rehearse the presentation" },
    { title: "Final run-through and timing check" },
  ],
  lab: [
    { title: "Read the lab manual and safety notes" },
    { title: "Set up the apparatus / environment" },
    { title: "Run the experiment and record raw data" },
    { title: "Do the calculations / data analysis" },
    { title: "Write: Objective and theory" },
    { title: "Write: Results, tables and graphs" },
    { title: "Write: Discussion of errors" },
    { title: "Write: Conclusion and check formatting" },
  ],
  case: [
    { title: "Read the case and identify the key issues" },
    { title: "Apply the theory / framework (Part 1)" },
    { title: "Analyse stakeholder 1 perspective" },
    { title: "Analyse stakeholder 2 perspective" },
    { title: "Propose solutions and justify them" },
    { title: "Write the executive summary" },
    { title: "Format, proofread and submit" },
  ],
  code: [
    { title: "Break down the requirements and agree on architecture" },
    { title: "Set up the repo / project structure" },
    { title: "Implement the core module" },
    { title: "Implement the UI / interface" },
    { title: "Implement the data / storage layer" },
    { title: "Write tests and fix bugs" },
    { title: "Write the report / documentation" },
    { title: "Final demo video / presentation prep" },
  ],
};
function templateTasks(key, names, due) {
  const tpl = TEMPLATES[key];
  if (!tpl || !names.length) return [];
  const n = names.length;
  // Deadlines spread evenly over the days before the due date (or 2 weeks if no due date),
  // leaving the last day free and starting from roughly the halfway point.
  const days = due ? daysUntil(due) : 15;
  const last = days - 1;
  if (last < 1) return tpl.map((item, i) => ({ title: item.title, owner: i % n, deadline: null })); // too close to the due date
  const first = Math.max(1, Math.floor(last / 2));
  const step = Math.max(0, Math.floor((last - first) / Math.max(1, tpl.length - 1)));
  return tpl.map((item, i) => {
    const d = new Date(today());
    d.setDate(d.getDate() + Math.min(last, first + step * i));
    return { title: item.title, owner: i % n, deadline: [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-") };
  });
}
// ---------- New-board file upload + AI auto-fill ----------
let createFileText = "";
async function onCreateFilePicked(file) {
  if (!file) return;
  $("#createDropTitle").textContent = t("readingFile") + " " + file.name + "…";
  $("#createGo").disabled = true;
  try {
    createFileText = (await readFile(file)).replace(/\s+\n/g, "\n").trim();
    if (createFileText.length < 40) throw new Error(t("aiNoText"));
    $("#createDrop").classList.add("has");
    $("#createDropTitle").textContent = file.name;
    $("#createDropSub").textContent = t("cfReadingMeta");
    // AI fills in the name / subject / due date from the brief; the user can still edit
    const r = await fetch("/api/breakdown", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "meta", text: createFileText.slice(0, 6000) }),
    });
    const j = await r.json().catch(() => ({}));
    const form = $("#createForm");
    if (r.ok && j.name) form.name.value = j.name;
    if (r.ok && j.subject) form.subject.value = j.subject;
    if (r.ok && j.due) form.due_date.value = j.due;
    $("#createDropSub").textContent = t("cfFileReady");
  } catch (err) {
    createFileText = "";
    $("#createDrop").classList.remove("has");
    $("#createDropTitle").textContent = t("cfDropTitle");
    $("#createDropSub").textContent = err.message;
  } finally { $("#createGo").disabled = false; }
}

async function createGroup(e) {
  e.preventDefault();
  const f = new FormData(e.target);
  const btn = $("#createGo");
  const useFile = createFileText.length >= 40;
  btn.disabled = true;
  try {
    const g = await addDoc(collection(fdb, "groups"), {
      name: f.get("name"), subject: f.get("subject"), due_date: f.get("due_date"), created_at: now(),
      ...(useFile ? { brief_text: createFileText.slice(0, 24000) } : {}),
    });
    const names = f.get("members").split("\n").map((n) => n.trim()).filter(Boolean);
    const b = writeBatch(fdb);
    // Pre-generate member doc ids so template tasks can reference them in the same batch
    const memberIds = names.map(() => doc(col(g.id, "members")).id);
    names.forEach((name, i) => b.set(doc(fdb, "groups", g.id, "members", memberIds[i]), { name, order: i }));
    const tpl = useFile ? [] : templateTasks($("#templateSelect").value, names, f.get("due_date"));
    tpl.forEach((item, i) => b.set(doc(col(g.id, "tasks")), {
      title: item.title, owner_id: memberIds[item.owner] || null, deadline: item.deadline,
      status: "todo", created_at: new Date(Date.now() + i).toISOString(), updated_at: serverTimestamp(), updated_by: null,
    }));
    await b.commit();
    await rememberBoard(g.id, f.get("name"), f.get("subject"), f.get("due_date"));
    lsSet("gk_setup_" + g.id, "show");
    if (useFile) {
      // stash the brief so the board page runs the AI split immediately after landing
      lsSet("gk_psplit_" + g.id, createFileText.slice(0, 24000));
    }
    location.href = `?g=${g.id}`;
  } catch (err) { alert(err.message); btn.disabled = false; }
}

// ---------- Board ----------
async function loadBoard() {
  // Loading state: spinner + skeleton while the board data arrives.
  // The class is removed only when BOTH the first task snapshot AND the group doc
  // have arrived (either order); an 8s timeout offers a retry if either stalls.
  document.body.classList.add("boardLoading");
  const bar = $("#loadingBar");
  bar?.classList.remove("hidden");
  let metaReady = false, done = false;
  const finish = () => {
    if (done || !boardLoaded || !metaReady) return;
    done = true;
    clearTimeout(giveUp);
    document.body.classList.remove("boardLoading");
    bar?.classList.add("hidden");
  };
  // 8s watchdog: a stalled Firestore listen or getDoc shows "tap to retry" instead of spinning forever
  const giveUp = setTimeout(() => {
    if (done) return;
    if (bar) {
      bar.classList.add("retry");
      bar.innerHTML = `<span>${t("loadStuck")}</span>`;
      bar.onclick = () => location.reload();
    } else document.body.classList.remove("boardLoading");
  }, 8000);
  const unsubs = [];
  const fail = () => {
    if (done) return;
    done = true;
    clearTimeout(giveUp);
    unsubs.forEach((u) => { try { u(); } catch {} });
    document.body.classList.remove("boardLoading");
    bar?.classList.add("hidden");
    $("#boardView").innerHTML = `<p class='card stateErr'>${t("loadError")}</p>`;
  };
  try {
    // Listeners first: they attach immediately, and both register error callbacks
    // (a listen that never errors and never fires was the stuck-loading race).
    unsubs.push(onSnapshot(query(col(groupId, "tasks"), orderBy("created_at")), (snap) => {
      tasks = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      boardLoaded = true; // first snapshot received: tasks.length 0 is now a real answer
      finish();           // one-time: clears the loading state once both sides arrived
      // EVERY snapshot re-renders — live updates must never need a reload.
      // (Before the group doc arrives, members/groupName are empty, so hold the paint.)
      if (metaReady) { render(); updateSetup(); updateAllDone(); }
    }, fail));
  unsubs.push(onSnapshot(query(col(groupId, "activity"), orderBy("at", "desc")), (snap) => {
    activity = snap.docs.map((d) => d.data());
    renderActivity();
    watchMyTasksMoved();
    renderNotifs();
    if (snap.docs.length > 30) snap.docs.slice(30).forEach((d) => deleteDoc(d.ref).catch(() => {}));
  }, () => {}));
    let gs, ms;
    [gs, ms] = await Promise.all([
      getDoc(doc(fdb, "groups", groupId)),
      getDocs(query(col(groupId, "members"), orderBy("order"))),
    ]);
    if (!gs.exists()) { fail(); $("#boardView").innerHTML = `<p class='card stateErr'>${t("boardNotFound")}</p>`; return; }
    const g = gs.data();
    members = ms.docs.map((d) => ({ id: d.id, ...d.data() }));

    $("#gName").textContent = g.name;
    $("#gSubject").textContent = g.subject || "";
    const d = daysUntil(g.due_date);
    $("#gDays").textContent = d >= 0 ? d : -d;
    $("#gDaysLabel").textContent = d < 0 ? t("daysLate") : d === 1 ? t("dayToSubmit") : t("daysToSubmit");
    $(".countdown").classList.toggle("late", d < 3);
    $("#avatars").innerHTML = members.map(avatar).join("");
    $("#ownerSelect").innerHTML = `<option value="">${t("unassigned")}</option>` +
      members.map((x) => `<option value="${x.id}">${esc(x.name)}</option>`).join("");
    groupName = g.name; groupMeta = { subject: g.subject, due: g.due_date, brief_text: g.brief_text || "", rubric_text: g.rubric_text || "", has_review: !!g.has_review, automations: g.automations || {} };
    document.querySelectorAll(".colReview, .tabReview").forEach((el) => el.classList.toggle("hidden", !g.has_review));
    $(".board").classList.toggle("fourCols", !!g.has_review);
    const savedMe = lsGet(meKey());
    myOwner = savedMe && members.some((x) => x.id === savedMe) ? savedMe : null;
    updateMyTasksBtn();
    metaReady = true;
    finish(); // one-time: clears loading state
    if (boardLoaded) { render(); updateSetup(); updateAllDone(); } // meta arrived last: paint now
    showColTab(document.querySelector("#colTabs .tab.on")?.dataset.tab || "todo"); // mobile tabs start on the current tab
    setTimeout(() => startTour(false), 800); // first-visit spotlight tour
    watchComments();
    watchNotes();
    watchMilestones();
    applyFiltersUI();
    // A file was uploaded on the create form: run the AI split now, preview open.
    const pendingSplit = lsGet("gk_psplit_" + groupId);
    if (pendingSplit && !viewOnly) {
      lsSet("gk_psplit_" + groupId, ""); // one-shot
      setTimeout(() => runPendingSplit(pendingSplit), 400);
    }
    rememberBoard(groupId, g.name, g.subject, g.due_date);
  } catch (e) {
    fail();
  }
}

function render() {
  const mem = (id) => members.find((x) => x.id === id);
  let mine = myOwner ? tasks.filter((x) => x.owner_id === myOwner) : tasks;
  if (filters.prio || filters.tag || filters.member) mine = mine.filter(matchesFilters);
  document.querySelectorAll(".col").forEach((col) => {
    const st = col.dataset.status;
    const list = mine.filter((x) => x.status === st);
    // automation: urgent tasks float to the top of their column
    list.sort((a, b) => (b.priority === "urgent" ? 1 : 0) - (a.priority === "urgent" ? 1 : 0));
    col.querySelector(".count").textContent = list.length;
    const tab = document.querySelector(`#colTabs .tab[data-tab="${st}"] .count`);
    if (tab) tab.textContent = list.length;
    col.querySelector(".list").innerHTML = list.map((task) => {
      const d = task.deadline ? daysUntil(task.deadline) : null;
      const late = d !== null && d < 0 && st !== "done";
      const soon = d !== null && d >= 0 && d <= 1 && st !== "done";
      const due = task.deadline ? `<span class="due ${late ? "late" : soon ? "soon" : ""}">${late ? t("overduePrefix") + " · " : ""}${fmtDate(task.deadline)}</span>` : "";
      const hasReview = groupMeta.has_review;
      const main = viewOnly ? "" : st === "todo" ? `<button class="go" data-id="${task.id}" data-to="doing">${t("colStart")}</button>`
        : st === "doing" ? (hasReview
          ? `<button class="go" data-id="${task.id}" data-to="review">${t("sendReview")}</button>`
          : `<button class="go ok" data-id="${task.id}" data-to="done">${t("colMarkDone")}</button>`)
        : st === "review" ? `<button class="go ok" data-id="${task.id}" data-to="done">${t("approve")}</button><button class="go ghost" data-id="${task.id}" data-to="doing">${t("sendBack")}</button>`
        : `<button class="go ghost" data-id="${task.id}" data-to="doing">${t("colReopen")}</button>`;
      const reviewer = st === "review" ? members.find((m) => m.id === task.reviewer_id) : null;
      const reviewerChip = st === "review" ? `<span class="revChip" title="${t("reviewerLbl")}">${t("reviewerLbl")}: <b>${esc(reviewer?.name || t("unassigned"))}</b></span>` : "";
      const m = mem(task.owner_id);
      const badge = task.check_score != null ? `<span class="score ${task.check_score >= 70 ? "ok" : task.check_score >= 40 ? "mid" : "low"}" title="${esc(task.checked_at || "")}">${task.check_score}</span>` : "";
      const cl = Array.isArray(task.checklist) ? task.checklist.filter((c) => c?.done).length : 0;
      const clChip = Array.isArray(task.checklist) && task.checklist.length ? `<span class="clChip ${viewOnly ? "" : "link"} ${cl === task.checklist.length ? "ok" : ""}">${cl}/${task.checklist.length}</span>` : "";
      const cN = taskCommentCounts[task.id] || 0;
      const cChip = cN ? `<span class="cChip" title="${t("commentsTitle")}">💬 ${cN}</span>` : "";
      const lN = Array.isArray(task.links) ? task.links.length : 0;
      const lChip = lN ? `<span class="cChip lChip" title="${t("linksTitle")}">📎 ${lN}</span>` : "";
      const flag = prioFlag(task.priority);
      const tagsRow = tagChips(task.tags);
      const dep = task.depends_on ? tasks.find((x) => x.id === task.depends_on) : null;
      const depDone = !dep || dep.status === "done";
      const blocked = task.depends_on && !depDone;
      const depChip = task.depends_on ? `<span class="depChip ${depDone ? "ok" : "blocked"}" title="${esc(dep?.title || "")}">${depDone ? "✓ " : "⛔ "}${t("waitingOnShort")}</span>` : "";
      return `<article class="task ${late ? "overdue" : ""} ${blocked ? "blockedCard" : ""}" data-id="${task.id}" tabindex="0" aria-label="${esc(task.title)}">
        <p>${esc(task.title)}${flag}${depChip}${badge}${clChip}${cChip}${lChip}</p>
        ${tagsRow ? `<div class="tagRow">${tagsRow}</div>` : ""}
        <div class="tRow">
          <label class="owner">${avatar(m)}<span>${esc(m ? m.name : t("unassigned"))}</span>
            ${viewOnly ? "" : `<select class="edit" data-field="owner_id" data-id="${task.id}" aria-label="${t("changeOwner")}">
              <option value="">${t("unassigned")}</option>
              ${members.map((x) => `<option value="${x.id}" ${x.id === task.owner_id ? "selected" : ""}>${esc(x.name)}</option>`).join("")}
            </select>`}</label>
          ${due}${reviewerChip}
        </div>
        ${viewOnly ? "" : `<div class="tActions">
          ${main}
          <details class="more"><summary aria-label="${t("moreOptions")}">•••</summary>
            <div class="menu">
              <label>${t("labelDue")}<input class="edit" type="date" data-field="deadline" data-id="${task.id}" value="${esc(task.deadline || "")}" /></label>
              <label>${t("priority")}<select class="edit" data-field="priority" data-id="${task.id}">
                ${PRIOS.map((p) => `<option value="${p === "normal" ? "" : p}" ${(task.priority || "normal") === p ? "selected" : ""}>${t("prio_" + p)}</option>`).join("")}
              </select></label>
              <div class="tagPickWrap">${t("tagsLbl")}${TAGS.map((x) => `<label class="tgPick"><input type="checkbox" data-tagset="${x}" data-id="${task.id}" ${Array.isArray(task.tags) && task.tags.includes(x) ? "checked" : ""} /><span>${t("tag_" + x)}</span></label>`).join("")}</div>
              ${st === "review" ? `<label>${t("reviewerLbl")}<select class="edit" data-field="reviewer_id" data-id="${task.id}">
                ${members.map((m) => `<option value="${m.id}" ${m.id === task.reviewer_id ? "selected" : ""}>${esc(m.name)}</option>`).join("")}
              </select></label>` : ""}
              <label>${t("effortLbl")}<select class="edit" data-field="effort" data-id="${task.id}">
                <option value="">${t("effortNone")}</option>
                ${["S", "M", "L"].map((s) => `<option value="${s}" ${task.effort === s ? "selected" : ""}>${t("effort_" + s)}</option>`).join("")}
              </select></label>
              ${milestones.length ? `<label>${t("msLinkLbl")}<select class="edit" data-field="milestone_id" data-id="${task.id}">
                <option value="">${t("msNone2")}</option>
                ${milestones.map((m) => `<option value="${m.id}" ${m.id === task.milestone_id ? "selected" : ""}>${esc(m.name)}</option>`).join("")}
              </select></label>` : ""}
              ${st !== "done" && task.owner_id ? `<button class="ghost" data-remind="${task.id}">${t("remindWA")}</button>` : ""}
              <button class="ghost" data-remind-me="${task.id}">${t("remindMe")}</button>
              <button class="ghost" data-comments="${task.id}">${t("commentsTitle")}${cN ? ` (${cN})` : ""}</button>
              <button class="ghost" data-deps="${task.id}">${t("waitingOn")}</button>
              <button class="ghost" data-links="${task.id}">${t("linksTitle")}${lN ? ` (${lN})` : ""}</button>
              <button class="ghost" data-time="${task.id}">${t("timeTitle")}${task.time_ms || task.timer_start ? ` (${msToClock(taskTime(task))})` : ""}</button>
              ${st === "doing" ? `<button class="ghost" data-id="${task.id}" data-to="todo">${t("moveBack")}</button>` : ""}
              <button class="ghost" data-check="${task.id}">${t("checkMyWork")}</button>
              <button class="ghost" data-breakdown="${task.id}">${t("breakItDown")}</button>
              ${task.checklist?.length ? `<button class="ghost" data-cl="${task.id}">${t("checklistOpen")}</button>` : ""}
              <button class="ghost danger" data-del="${task.id}">${t("deleteTaskBtn")}</button>
            </div>
          </details>
        </div>`}
      </article>`;
    }).join("") || `<div class="empty">${(filters.prio || filters.tag || filters.member) && tasks.length ? t("emptyFiltered") : st === "todo" ? (tasks.length ? t("emptyTodoFiltered") : t("emptyTodo")) : st === "doing" ? t("emptyDoing") : st === "review" ? t("emptyReview") : t("emptyDone")}</div>`;
  });

  const doneN = mine.filter((x) => x.status === "done").length;
  const pct = mine.length ? Math.round((doneN / mine.length) * 100) : 0;
  $("#progFill").style.width = pct + "%";
  $("#progText").textContent = mine.length ? `${doneN}/${mine.length} ${t("tasksDone")}` : t("noTasksYet");

  updateAlertBar();
  renderActiveView();

  $("#contrib").innerHTML = members.map((m) => {
    const mine = tasks.filter((x) => x.owner_id === m.id);
    const done = mine.filter((x) => x.status === "done").length;
    const p = mine.length ? Math.round((done / mine.length) * 100) : 0;
    return `<div class="bar">${avatar(m)}<span class="bn">${esc(m.name)}</span><div class="track"><div class="fill" style="width:${p}%"></div></div><span class="bc">${done}/${mine.length}</span></div>`;
  }).join("");
}

// Deadline alert bar: overdue / due soon, not-done tasks only
// Board fully done? (banner added in the celebration round)
// Board fully done? Show the "Siap!" banner (and celebrate once).
// Never before the first task snapshot has arrived: tasks.length 0 must read "not done yet".
let boardLoaded = false;
function updateAllDone() {
  const allDone = boardLoaded && tasks.length > 0 && tasks.every((x) => x.status === "done");
  const bar = $("#allDoneBar");
  if (!bar) return;
  if (allDone && bar.classList.contains("hidden")) {
    bar.classList.remove("hidden");
    confetti(60);
  } else if (!allDone && !bar.classList.contains("hidden")) {
    bar.classList.add("hidden");
  }
}

// Small pure-JS confetti burst from the top of an element (or screen top).
const REDUCED = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
function confetti(n = 36, anchor) {
  if (REDUCED()) return;
  const host = anchor || document.body;
  const r0 = anchor ? anchor.getBoundingClientRect() : { left: innerWidth / 2, top: 60, width: 0, height: 0 };
  const colors = ["#FFE45C", "#E0475B", "#1F9D6B", "#2F5BD3", "#8B4BD6"];
  for (let i = 0; i < n; i++) {
    const p = document.createElement("i");
    p.className = "confetti";
    p.style.left = (r0.left + r0.width / 2 + (Math.random() * 60 - 30)) + "px";
    p.style.top = (r0.top + r0.height / 2) + "px";
    p.style.background = colors[i % colors.length];
    const drift = Math.random() * 240 - 120;
    const drop = 140 + Math.random() * 220;
    p.style.setProperty("--drift", drift + "px");
    p.style.setProperty("--drop", drop + "px");
    p.style.animationDelay = (Math.random() * 0.15) + "s";
    host.appendChild(p);
    setTimeout(() => p.remove(), 1400);
  }
}

function updateAlertBar() {
  const mine = myOwner ? tasks.filter((x) => x.owner_id === myOwner) : tasks;
  const notDone = mine.filter((x) => x.status !== "done" && x.deadline);
  const overdue = notDone.filter((x) => daysUntil(x.deadline) < 0);
  const dueToday = notDone.filter((x) => daysUntil(x.deadline) === 0);
  const dueSoon = notDone.filter((x) => daysUntil(x.deadline) === 1);
  const bar = $("#alertBar");
  const parts = [];
  if (overdue.length) parts.push(`${overdue.length} ${t("taskS")}${overdue.length > 1 && lang === "en" ? "s" : ""} ${t("overdueTasks")}`);
  if (dueToday.length) parts.push(`${dueToday.length} ${t("dueToday")}`);
  if (dueSoon.length) parts.push(`${dueSoon.length} ${t("dueTomorrow")}`);
  if (parts.length) {
    bar.textContent = parts.join(" · ");
    bar.className = "alertBar " + (overdue.length ? "red" : "yellow");
    bar.dataset.first = (overdue[0] || dueToday[0] || dueSoon[0]).id;
  } else { bar.className = "alertBar hidden"; delete bar.dataset.first; }
}

async function addTask(e) {
  e.preventDefault();
  const f = new FormData(e.target);
  const row = { title: f.get("title"), owner_id: f.get("owner_id") || null, deadline: f.get("deadline") || null, priority: f.get("priority") || null, tags: [], status: "todo", created_at: now(), updated_at: serverTimestamp(), updated_by: myOwner || null };
  try { await addDoc(col(groupId, "tasks"), row); e.target.reset(); toast(t("taskAdded")); logActivity("created", row.title); }
  catch (err) { alert(err.message); }
}

async function onBoardClick(e) {
  const chip = e.target.closest(".clChip, .cChip");
  if (chip) {
    const card = chip.closest("article.task");
    if (card) {
      if (chip.classList.contains("lChip")) { openLinks(card.dataset.id); return; }
      if (chip.classList.contains("cChip")) { openComments(card.dataset.id); return; }
      openChecklist(card.dataset.id, false); return;
    }
  }
  const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.to) {
    const task = tasks.find((x) => x.id === b.dataset.id);
    if (b.dataset.to === "doing" && task?.depends_on) {
      const dep = tasks.find((x) => x.id === task.depends_on);
      if (dep && dep.status !== "done") { toast(t("blockedToast")); return; }
    }
    try {
      const card = b.closest("article.task");
      const patch = { status: b.dataset.to, updated_at: serverTimestamp(), updated_by: myOwner || null };
      if (b.dataset.to === "review") {
        // auto-suggest a reviewer who didn't write the task
        const others = members.filter((m) => m.id !== task?.owner_id);
        const reviewer = others.find((m) => m.id !== myOwner) || others[0] || members[0];
        if (reviewer) patch.reviewer_id = reviewer.id;
      }
      await updateDoc(doc(col(groupId, "tasks"), b.dataset.id), patch);
      toast(b.dataset.to === "done" ? t("markedDone") : b.dataset.to === "doing" ? t("movedDoing") : b.dataset.to === "review" ? t("sentReview") : t("movedTodo"));
      if (b.dataset.to === "done" && card) confetti(24, card);
      const task = tasks.find((x) => x.id === b.dataset.id);
      logActivity(b.dataset.to === "done" ? "done" : b.dataset.to === "doing" ? "moved" : "reopened", task?.title);
      if (b.dataset.to === "done" && task) runDoneAutomations(task);
    } catch (err) { toast(t("moveErr")); }
  } else if (b.dataset.del) {
    if (!confirm(t("deleteTask"))) return;
    const victim = tasks.find((x) => x.id === b.dataset.del);
    try { await deleteDoc(doc(col(groupId, "tasks"), b.dataset.del)); toast(t("taskDeleted")); logActivity("deleted", victim?.title); }
    catch (err) { toast(t("delErr")); }
  } else if (b.dataset.remind) {
    remind(tasks.find((x) => x.id === b.dataset.remind));
  } else if (b.dataset.check) {
    openCheck(b.dataset.check);
  } else if (b.dataset.remindMe) {
    setTaskReminder(b.dataset.remindMe);
  } else if (b.dataset.comments) {
    openComments(b.dataset.comments);
  } else if (b.dataset.deps) {
    openDeps(b.dataset.deps);
  } else if (b.dataset.links) {
    openLinks(b.dataset.links);
  } else if (b.dataset.time) {
    openTimeTrack(b.dataset.time);
  } else if (b.dataset.breakdown) {
    openChecklist(b.dataset.breakdown, true);
  } else if (b.dataset.cl) {
    openChecklist(b.dataset.cl, false);
  }
}

// Inline edits (owner / deadline)
async function onBoardChange(e) {
  const tg = e.target.closest("[data-tagset]");
  if (tg) {
    const task = tasks.find((x) => x.id === tg.dataset.id);
    if (!task) return;
    const set = new Set(Array.isArray(task.tags) ? task.tags : []);
    if (tg.checked) set.add(tg.dataset.tagset); else set.delete(tg.dataset.tagset);
    try { await updateDoc(doc(col(groupId, "tasks"), task.id), { tags: [...set], updated_at: serverTimestamp(), updated_by: myOwner || null }); toast(t("tagsUpdated")); }
    catch (err) { toast(t("saveErr")); }
    return;
  }
  const el = e.target.closest(".edit"); if (!el) return;
  try {
    const before = tasks.find((x) => x.id === el.dataset.id);
    await updateDoc(doc(col(groupId, "tasks"), el.dataset.id), { [el.dataset.field]: el.value || null, updated_at: serverTimestamp(), updated_by: myOwner || null });
    toast(el.dataset.field === "deadline" ? t("dueUpdated") : t("ownerUpdated"));
    if (el.dataset.field === "owner_id" && before && before.owner_id !== (el.value || null)) logActivity("assigned", before.title);
  } catch (err) { toast(t("saveErr")); }
}

// ---------- WhatsApp reminder ----------
function remind(t) {
  const who = members.find((m) => m.id === t.owner_id)?.name || (lang === "bm" ? "korang" : "guys");
  const d = t.deadline ? daysUntil(t.deadline) : null;
  const when = d === null ? "" : d < 0 ? ` (dah lewat ${-d} hari 😬)` : d === 0 ? (lang === "bm" ? " (hantar hari ini!)" : " (due today!)") : d === 1 ? (lang === "bm" ? " (hantar esok!)" : " (due tomorrow ah)") : ` (${lang === "bm" ? d + " hari lagi" : "due in " + d + " days"})`;
  const lines = [
    (lang === "bm" ? `Eh ${who}, semakan cepat untuk ${groupName} 🙏` : `Eh ${who}, quick check for ${groupName} 🙏`),
    `"${t.title}"${when}`,
    `${lang === "bm" ? "Boleh kemas kini di papan bila dah siap?" : "Can update on the board once done?"} ${location.href}`,
  ];
  window.open("https://wa.me/?text=" + encodeURIComponent(lines.join("\n")), "_blank");
}

// ---------- AI: assignment file / brief -> tasks shared between members ----------
let aiFileText = "";
async function readFile(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith(".txt")) return await file.text();
  if (name.endsWith(".docx")) {
    const mammoth = (await import("https://cdn.jsdelivr.net/npm/mammoth@1.8.0/mammoth.browser.min.js/+esm")).default;
    const r = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    return r.value;
  }
  if (name.endsWith(".pdf")) {
    const pdfjs = await import("https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/build/pdf.min.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.4.168/build/pdf.worker.min.mjs";
    const pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    let out = "";
    for (let i = 1; i <= Math.min(pdf.numPages, 30); i++) {
      const page = await pdf.getPage(i);
      out += (await page.getTextContent()).items.map((x) => x.str).join(" ") + "\n";
    }
    return out;
  }
  throw new Error("Please upload a PDF, Word (.docx) or .txt file.");
}
async function onFilePicked(file) {
  if (!file) return;
  const drop = $("#drop");
  $("#dropTitle").textContent = t("readingFile") + " " + file.name + "…";
  try {
    aiFileText = (await readFile(file)).replace(/\s+\n/g, "\n").trim();
    if (aiFileText.length < 40) throw new Error(t("aiNoText"));
    drop.classList.add("has");
    $("#dropTitle").textContent = file.name;
    $("#dropSub").textContent = `${aiFileText.split(/\s+/).length} ${t("aiWords")}`;
  } catch (err) {
    aiFileText = ""; drop.classList.remove("has");
    $("#dropTitle").textContent = t("dropTitle");
    $("#dropSub").textContent = err.message;
  }
}

async function runPendingSplit(text) {
  aiFileText = text;
  openDialogSel("#aiDialog");
  $("#drop").classList.add("has");
  $("#dropTitle").textContent = t("cfFromCreate");
  $("#dropSub").textContent = t("cfSplitting");
  await aiGenerate();
}

async function aiGenerate() {
  const text = (aiFileText || $("#aiText").value).trim();
  if (!text) { $("#aiStatus").textContent = t("aiNeedFile"); return; }
  $("#aiStatus").textContent = t("aiReading"); $("#aiAdd").classList.add("hidden"); $("#aiGo").disabled = true;
  try {
    const r = await fetch("/api/breakdown", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: text.slice(0, 24000), members: members.map((m) => m.name), dueDate: groupMeta.due || null, today: new Date().toISOString().slice(0, 10) }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || t("aiError"));
    aiTasks = (j.tasks || []).map((task) => ({ ...task, owner_id: byName(task.owner) }));
    renderAiPreview();
    $("#aiStatus").textContent = aiTasks.length ? `${aiTasks.length} ${t("aiStatusShared")} ${members.length} ${t("membersWord")}` : t("aiStatusNo");
    $("#aiAdd").classList.toggle("hidden", !aiTasks.length);
    // Remember the brief so "Check my work" can compare submissions against it
    try { await updateDoc(doc(fdb, "groups", groupId), { brief_text: text.slice(0, 24000) }); } catch {}
  } catch (err) { $("#aiStatus").textContent = err.message; }
  finally { $("#aiGo").disabled = false; }
}
const byName = (n) => members.find((m) => m.name.toLowerCase() === String(n || "").trim().toLowerCase())?.id || null;
function renderAiPreview() {
  $("#aiPreview").innerHTML = aiTasks.map((task, i) => `<div class="aiTask">
      <input type="text" data-ai="${i}" data-k="title" value="${esc(task.title)}" aria-label="${t("taskTitle")}" />
      <select data-ai="${i}" data-k="owner_id" aria-label="${t("whoDoing")}"><option value="">${t("unassigned")}</option>${members.map((m) => `<option value="${m.id}" ${m.id === task.owner_id ? "selected" : ""}>${esc(m.name)}</option>`).join("")}</select>
      <input type="date" data-ai="${i}" data-k="deadline" value="${esc(task.deadline || "")}" aria-label="${t("labelDue")}" />
    </div>`).join("");
}
const validDate = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || "")) ? d : null;
async function aiAdd() {
  const b = writeBatch(fdb);
  aiTasks.forEach((task, i) => {
    const row = { title: task.title, owner_id: task.owner_id || null, deadline: validDate(task.deadline), status: "todo", created_at: new Date(Date.now() + i).toISOString(), updated_at: serverTimestamp(), updated_by: myOwner || null };
    b.set(doc(col(groupId, "tasks")), row);
  });
  try { await b.commit(); } catch (err) { return alert(err.message); }
  $("#aiDialog").close(); toast(`${aiTasks.length} ${t("splitAdded")}`);
  aiTasks.forEach((task) => logActivity("created", task.title));
  aiTasks = []; aiFileText = ""; $("#aiText").value = ""; $("#aiPreview").innerHTML = ""; $("#aiStatus").textContent = "";
  $("#drop").classList.remove("has"); $("#dropTitle").textContent = t("dropTitle"); $("#dropSub").textContent = t("dropSub");
}

// ---------- AI work checker ----------
let checkTaskId = null, checkWorkText = "", checkPartName = "";
function openCheck(taskId) {
  const task = tasks.find((x) => x.id === taskId);
  if (!task) return;
  checkTaskId = taskId; checkWorkText = ""; checkPartName = "";
  $("#checkTask").textContent = `"${task.title}"`;
  $("#checkResult").innerHTML = ""; $("#checkStatus").textContent = "";
  $("#checkDrop").classList.remove("has");
  $("#checkDropTitle").textContent = t("checkDropTitle");
  $("#checkDropSub").textContent = t("checkDropSub");
  $("#checkPasteWrap").hidden = !!groupMeta.brief_text;
  $("#checkGo").disabled = false;
  openDialogSel("#checkDialog");
}
async function onCheckFilePicked(file) {
  if (!file) return;
  $("#checkDropTitle").textContent = t("readingFile") + " " + file.name + "…";
  try {
    checkWorkText = (await readFile(file)).replace(/\s+\n/g, "\n").trim();
    if (checkWorkText.length < 40) throw new Error(t("aiNoText"));
    checkPartName = file.name;
    $("#checkDrop").classList.add("has");
    $("#checkDropTitle").textContent = file.name;
    $("#checkDropSub").textContent = `${checkWorkText.split(/\s+/).length} ${t("aiWords")}`;
  } catch (err) {
    checkWorkText = ""; checkPartName = "";
    $("#checkDrop").classList.remove("has");
    $("#checkDropTitle").textContent = t("checkDropTitle");
    $("#checkDropSub").textContent = err.message;
  }
}
async function saveMyPart() {
  const task = tasks.find((x) => x.id === checkTaskId);
  if (!task || !checkWorkText) { $("#checkStatus").textContent = t("checkNeedWork"); return; }
  $("#checkSavePart").disabled = true;
  try {
    await updateDoc(doc(col(groupId, "tasks"), checkTaskId), { part_text: checkWorkText.slice(0, 40000), part_name: checkPartName || "", part_updated_at: now() });
    toast(t("partSaved"));
  } catch (err) { $("#checkStatus").textContent = t("saveErr"); }
  finally { $("#checkSavePart").disabled = false; }
}
async function runCheck() {
  const task = tasks.find((x) => x.id === checkTaskId);
  if (!task) return;
  const work = checkWorkText || "";
  const brief = groupMeta.brief_text || $("#checkBriefText").value.trim();
  if (!work && !brief) { $("#checkStatus").textContent = t("checkNeedWork"); return; }
  if (work.length < 40) { $("#checkStatus").textContent = t("checkNeedWork"); return; }
  $("#checkStatus").textContent = t("checkReading");
  $("#checkGo").disabled = true;
  try {
    const r = await fetch("/api/breakdown", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "check", task: { title: task.title, deadline: task.deadline || null }, work, brief, lang }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || t("aiError"));
    $("#checkStatus").textContent = "";
    renderCheckResult(j);
    await updateDoc(doc(col(groupId, "tasks"), checkTaskId), { check_score: j.score, checked_at: now() });
    logActivity("checked", task.title, { score: j.score });
    toast(t("checkSaved"));
  } catch (err) { $("#checkStatus").textContent = err.message; }
  finally { $("#checkGo").disabled = false; }
}
function renderCheckResult(j) {
  const list = (arr, cls, mark) => arr.length ? `<ul class="ckList ${cls}">${arr.map((x) => `<li>${esc(String(x))}</li>`).join("")}</ul>` : "";
  $("#checkResult").innerHTML = `<div class="ckScore">
      <b class="${j.score >= 70 ? "ok" : j.score >= 40 ? "mid" : "low"}">${j.score}</b><span>${t("checkScoreLbl")}</span>
    </div>
    ${j.covered.length ? `<b class="ckLbl">${t("checkCovered")}</b>${list(j.covered, "ok", "✓")}` : ""}
    ${j.missing.length ? `<b class="ckLbl">${t("checkMissing")}</b>${list(j.missing, "miss", "✗")}` : ""}
    ${j.tips.length ? `<b class="ckLbl">${t("checkTips")}</b>${list(j.tips, "tip", "→")}` : ""}`;
}
// ---------- Team health & free-rider nudges ----------
const INACTIVE_DAYS = 3;
const toDate = (v) => { const d = v?.toDate ? v.toDate() : v ? new Date(v) : null; return d && !isNaN(d) ? d : null; };
function healthRows() {
  return members.map((m) => {
    const mine = tasks.filter((x) => x.owner_id === m.id);
    const done = mine.filter((x) => x.status === "done").length;
    const overdue = mine.filter((x) => x.status !== "done" && x.deadline && daysUntil(x.deadline) < 0).length;
    // last activity, three sources (updated_by is often missing on older writes):
    // 1. tasks this member updated, 2. tasks they OWN (created/updated timestamps),
    // 3. activity-log entries with their name
    const stamps = [];
    for (const x of tasks) {
      if (x.updated_by === m.id && toDate(x.updated_at)) stamps.push(toDate(x.updated_at));
      if (x.owner_id === m.id) {
        if (toDate(x.updated_at)) stamps.push(toDate(x.updated_at));
        if (x.created_at) { const c = new Date(x.created_at); if (!isNaN(c)) stamps.push(c); }
      }
    }
    for (const a of activity) {
      if (a.who && a.who === m.name && a.at) { const d = new Date(a.at); if (!isNaN(d)) stamps.push(d); }
    }
    const lastActive = stamps.length ? new Date(Math.max(...stamps.map((d) => d.getTime()))) : null;
    const inactiveDays = lastActive ? Math.floor((Date.now() - lastActive.getTime()) / 86400000) : null;
    // only flag "no activity" when the member truly has nothing: no tasks at all AND no log entries
    const trulyInactive = !lastActive && mine.length === 0 && !activity.some((a) => a.who === m.name);
    const flagged = trulyInactive || (inactiveDays !== null && inactiveDays >= INACTIVE_DAYS) || overdue > 0;
    return { m, assigned: mine.length, done, overdue, lastActive, inactiveDays, flagged };
  });
}
const relWhen = (d) => {
  if (!d) return t("never");
  const days = Math.floor((Date.now() - d.getTime()) / 86400000);
  if (days <= 0) return t("today");
  if (days === 1) return t("yesterday");
  return `${days} ${t("daysAgo")}`;
};
function openHealth() {
  const rows = healthRows();
  $("#healthList").innerHTML = rows.map((r) => `<div class="hRow ${r.flagged ? "flag" : ""}">
      <div class="csHead">${avatar(r.m)}<b>${esc(r.m.name)}</b>${r.flagged ? `<span class="hFlag" title="${t("healthFlag")}">⚑</span>` : ""}<span class="bc">${r.done}/${r.assigned}${r.overdue ? ` · ${r.overdue} ${t("overdueTasks")}` : ""}</span></div>
      <div class="hMeta">${t("lastActive")}: ${r.lastActive ? relWhen(r.lastActive) : t("never")}${r.flagged && r.inactiveDays !== null && r.inactiveDays >= INACTIVE_DAYS ? ` · ${t("inactive")} ${r.inactiveDays}+ ${t("days")}` : ""}</div>
      ${r.flagged ? `<button class="ghost small" data-nudge="${r.m.id}">${t("nudgeBtn")}</button>` : ""}
    </div>`).join("");
  openDialogSel("#healthDialog");
}
let nudgeMember = null, nudgeFirmer = false;
async function openNudge(memberId, firmer) {
  nudgeMember = members.find((m) => m.id === memberId);
  if (!nudgeMember) return;
  nudgeFirmer = !!firmer;
  const r = healthRows().find((x) => x.m.id === memberId);
  $("#nudgeTitle").textContent = `${t("nudgeTitle")} — ${nudgeMember.name}`;
  $("#nudgeText").value = "";
  $("#nudgeStatus").textContent = t("nudgeWriting");
  openDialogSel("#nudgeDialog");
  try {
    const res = await fetch("/api/breakdown", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "nudge",
        member: { name: nudgeMember.name },
        board: { name: groupName, due_date: groupMeta.due || null, today: now().slice(0, 10) },
        stats: { done: r.done, assigned: r.assigned, overdue: r.overdue, lastActive: r.lastActive ? r.lastActive.toISOString().slice(0, 10) : "never" },
        firmer: nudgeFirmer, lang,
      }),
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(j.error || t("aiError"));
    $("#nudgeText").value = j.message;
    $("#nudgeStatus").textContent = "";
  } catch (err) {
    $("#nudgeStatus").textContent = err.message;
    $("#nudgeText").value = buildFallbackNudge(nudgeMember);
  }
}
function buildFallbackNudge(m) {
  const r = healthRows().find((x) => x.m.id === m.id);
  return lang === "bm"
    ? `Eh ${m.name}, ${groupName}${r.overdue ? ` — ada ${r.overdue} tugasan dah lewat ni` : ""}. Boleh update di papan bila dah buat? ${location.href}`
    : `Eh ${m.name}, quick one for ${groupName}${r.overdue ? ` — ${r.overdue} task(s) are overdue` : ""}. Can you update the board once you're done? ${location.href}`;
}
function sendNudge() {
  const text = $("#nudgeText").value.trim() || buildFallbackNudge(nudgeMember);
  window.open("https://wa.me/?text=" + encodeURIComponent(text), "_blank");
  $("#nudgeDialog").close();
}
// ---------- Build final report from members' parts ----------
let reportParts = []; // [{id, include, title, owner, text, updated}]
function openReport() {
  const withParts = tasks.filter((x) => x.part_text);
  if (!withParts.length) {
    // friendly empty state instead of a dead-end toast: explain the 2 steps,
    // and jump straight into "Check my work" on one of my open tasks
    const mine = tasks.filter((x) => x.status !== "done" && (x.owner_id === myOwner || !myOwner));
    const first = mine[0] || tasks[0];
    $("#reportParts").innerHTML = `<div class="rpEmpty">
      <b>${t("rpEmptyTitle")}</b>
      <p>${t("rpEmptyStep1")}</p>
      <p>${t("rpEmptyStep2")}</p>
      ${first ? `<button id="rpEmptyGo" type="button" class="small">${t("rpEmptyGo")} — "${esc(first.title.slice(0, 40))}${first.title.length > 40 ? "…" : ""}"</button>` : ""}
    </div>`;
    $("#reportStatus").textContent = "";
    openDialogSel("#reportDialog");
    $("#rpEmptyGo")?.addEventListener("click", () => { $("#reportDialog").close(); openCheck(first.id); });
    return;
  }
  reportParts = withParts
    .sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")))
    .map((x) => ({ id: x.id, include: true, title: x.title, owner: members.find((m) => m.id === x.owner_id)?.name || null, text: x.part_text, updated: x.part_updated_at || null, name: x.part_name || "" }));
  $("#reportStatus").textContent = "";
  renderReportParts();
  $("#reportSmooth").checked = false;
  $("#rubricStatus").textContent = ""; $("#rubricResult").innerHTML = "";
  $("#simStatus").textContent = ""; $("#simResult").innerHTML = "";
  $("#rubricText").value = groupMeta.rubric_text || "";
  $("#rubricDrop").classList.remove("has");
  $("#rubricDropTitle").textContent = t("rubricDropTitle");
  $("#rubricDropSub").textContent = t("rubricDropSub");
  openDialogSel("#reportDialog");
}
function renderReportParts() {
  $("#reportParts").innerHTML = reportParts.map((p, i) => `<div class="rpRow">
      <label class="chk"><input type="checkbox" data-rp-keep="${i}" ${p.include ? "checked" : ""} /><span></span></label>
      <span class="rpTitle">${esc(p.title)}</span>
      <span class="rpMeta">${esc(p.owner || t("unassigned"))}${p.name ? ` · ${esc(p.name)}` : ""}</span>
      <button class="ghost small" data-rp-up="${i}" ${i === 0 ? "disabled" : ""} aria-label="${t("moveUp")}">↑</button>
      <button class="ghost small" data-rp-down="${i}" ${i === reportParts.length - 1 ? "disabled" : ""} aria-label="${t("moveDown")}">↓</button>
    </div>`).join("");
}
$("#reportParts").addEventListener("click", (e) => {
  const up = e.target.closest("[data-rp-up]"), down = e.target.closest("[data-rp-down]");
  if (up && !up.disabled) { const i = +up.dataset.rpUp; [reportParts[i - 1], reportParts[i]] = [reportParts[i], reportParts[i - 1]]; renderReportParts(); }
  else if (down && !down.disabled) { const i = +down.dataset.rpDown; [reportParts[i + 1], reportParts[i]] = [reportParts[i], reportParts[i + 1]]; renderReportParts(); }
});
$("#reportParts").addEventListener("change", (e) => {
  const el = e.target.closest("[data-rp-keep]"); if (!el) return;
  reportParts[+el.dataset.rpKeep].include = el.checked;
});
async function fetchSmoothBits() {
  const chosen = reportParts.filter((p) => p.include);
  if (chosen.length < 2) return null;
  try {
    const r = await fetch("/api/breakdown", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "merge", board: { name: groupName, subject: groupMeta.subject || "", due_date: groupMeta.due || null }, parts: chosen.map((p) => ({ title: p.title, owner: p.owner })), lang }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error);
    return j;
  } catch (err) { $("#reportStatus").textContent = t("reportSmoothFail"); return null; }
}
async function buildReport() {
  const chosen = reportParts.filter((p) => p.include);
  if (!chosen.length) { $("#reportStatus").textContent = t("reportPickOne"); return; }
  $("#reportGo").disabled = true;
  $("#reportStatus").textContent = t("reportBuilding");
  let smooth = null;
  try {
    if ($("#reportSmooth").checked) smooth = await fetchSmoothBits();
    const docx = await import("https://cdn.jsdelivr.net/npm/docx@9/+esm");
    const { Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, Table, TableRow, TableCell, WidthType } = docx;
    const children = [
      new Paragraph({ text: groupName, heading: HeadingLevel.TITLE, alignment: AlignmentType.CENTER }),
      new Paragraph({ text: groupMeta.subject || "", alignment: AlignmentType.CENTER, spacing: { after: 200 } }),
      new Paragraph({ text: members.map((m) => m.name).join(" · "), alignment: AlignmentType.CENTER }),
      groupMeta.due ? new Paragraph({ text: t("due") + ": " + groupMeta.due, alignment: AlignmentType.CENTER, spacing: { after: 400 } }) : new Paragraph({ spacing: { after: 400 } }),
      new Paragraph({ text: t("reportContents"), heading: HeadingLevel.HEADING_1 }),
      ...chosen.map((p, i) => new Paragraph({ text: `${i + 1}. ${p.title}` })),
    ];
    if (smooth?.intro) children.push(new Paragraph({ text: smooth.intro, spacing: { before: 300, after: 200 } }));
    chosen.forEach((p, i) => {
      children.push(new Paragraph({ text: p.title, heading: HeadingLevel.HEADING_1 }));
      if (p.owner) children.push(new Paragraph({ children: [new TextRun({ text: p.owner, italics: true, size: 18, color: "4E5B78" })], spacing: { after: 120 } }));
      for (const para of p.text.split(/\n{2,}/)) {
        if (para.trim()) children.push(new Paragraph({ text: para.trim() }));
      }
      const link = smooth?.transitions?.find((x) => x.after === i && i < chosen.length - 1);
      if (link) children.push(new Paragraph({ text: link.text, spacing: { before: 160, after: 160 } }));
    });
    if (smooth?.outro) children.push(new Paragraph({ text: smooth.outro, spacing: { before: 300 } }));
    children.push(new Paragraph({ text: t("reportAppendix"), heading: HeadingLevel.HEADING_1, pageBreakBefore: true }));
    const rows = [new TableRow({ children: [t("reportColMember"), t("reportColTasks"), t("reportColDone")].map((h) => new TableCell({ children: [new Paragraph({ text: h, bold: true })] })) })];
    for (const r of contribRows()) rows.push(new TableRow({ children: [r.m.name, String(r.mine.length), String(r.done.length)].map((v) => new TableCell({ children: [new Paragraph({ text: v })] })) }));
    children.push(new Table({ rows, width: { size: 100, type: WidthType.PERCENTAGE } }));
    const doc = new Document({ sections: [{ children }] });
    const blob = await Packer.toBlob(doc);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = groupName.replace(/[\\/:*?"<>|]/g, "_") + ".docx";
    a.click();
    URL.revokeObjectURL(a.href);
    $("#reportStatus").textContent = "";
    toast(t("reportDone"));
  } catch (err) { $("#reportStatus").textContent = err.message || t("reportSmoothFail"); }
  finally { $("#reportGo").disabled = false; }
}

// ---------- Extra views: List / Calendar / Timeline ----------
let curView = "board";
function showView(v) {
  curView = v;
  document.querySelectorAll(".vsBtn").forEach((b) => {
    const on = b.dataset.view === v;
    b.classList.toggle("on", on);
    b.setAttribute("aria-selected", String(on));
  });
  $("#listView").classList.toggle("hidden", v !== "list");
  $("#calView").classList.toggle("hidden", v !== "calendar");
  $("#tlView").classList.toggle("hidden", v !== "timeline");
  const board = $(".board"), tabs = $("#colTabs");
  const mobile = board.classList;
  board.classList.toggle("hidden", v !== "board");
  tabs.classList.toggle("hidden", v !== "board");
  $("#wlView").classList.toggle("hidden", v !== "workload");
  if (v === "list") renderList();
  if (v === "calendar") renderCalendar();
  if (v === "timeline") renderTimeline();
  if (v === "workload") renderWorkload();
}
$("#viewSwitch").addEventListener("click", (e) => {
  const b = e.target.closest(".vsBtn"); if (!b) return;
  showView(b.dataset.view);
});

let listSort = { key: "deadline", dir: 1 };
function renderList() {
  const mem = (id) => members.find((x) => x.id === id);
  let rows = [...tasks];
  if (myOwner) rows = rows.filter((x) => x.owner_id === myOwner);
  if (filters.prio || filters.tag || filters.member) rows = rows.filter(matchesFilters);
  const val = (tk) => {
    switch (listSort.key) {
      case "title": return String(tk.title || "").toLowerCase();
      case "owner_id": return (mem(tk.owner_id)?.name || "zzz").toLowerCase();
      case "status": return tk.status || "";
      case "priority": return tk.priority || "normal";
      case "deadline": return tk.deadline || "9999-99-99";
      default: return "";
    }
  };
  rows.sort((a, b) => val(a).localeCompare(val(b)) * listSort.dir);
  const statusLbl = { todo: t("colTodo"), doing: t("colDoing"), review: t("colReview"), done: t("colDone") };
  $("#listBody").innerHTML = rows.map((tk) => {
    const d = tk.deadline ? daysUntil(tk.deadline) : null;
    const late = d !== null && d < 0 && tk.status !== "done";
    return `<tr tabindex="0">
      <td>${esc(tk.title)}${prioFlag(tk.priority)}</td>
      <td>${esc(mem(tk.owner_id)?.name || t("unassigned"))}</td>
      <td><span class="stDot ${tk.status}"></span>${statusLbl[tk.status]}</td>
      <td>${t("prio_" + (tk.priority || "normal"))}</td>
      <td class="${late ? "lateTxt" : ""}">${tk.deadline ? fmtDate(tk.deadline) : "—"}</td>
    </tr>`;
  }).join("") || `<tr><td colspan="5"><div class="empty">${t("emptyFiltered")}</div></td></tr>`;
}
$("#listView").addEventListener("click", (e) => {
  const th = e.target.closest("th.sortable"); if (!th) return;
  const key = th.dataset.sort;
  if (listSort.key === key) listSort.dir *= -1; else { listSort.key = key; listSort.dir = 1; }
  renderList();
});
$("#listView").addEventListener("keydown", (e) => {
  const th = e.target.closest("th.sortable"); if (!th || (e.key !== "Enter" && e.key !== " ")) return;
  e.preventDefault();
  const key = th.dataset.sort;
  if (listSort.key === key) listSort.dir *= -1; else { listSort.key = key; listSort.dir = 1; }
  renderList();
});

let calMonth = null; // {y, m} 0-based; defaults to current month
function renderCalendar() {
  const now0 = new Date();
  if (!calMonth) calMonth = { y: now0.getFullYear(), m: now0.getMonth() };
  const { y, m } = calMonth;
  $("#calTitle").textContent = new Date(y, m, 1).toLocaleDateString(lang === "bm" ? "ms-MY" : "en-MY", { month: "long", year: "numeric" });
  const first = new Date(y, m, 1);
  const startPad = (first.getDay() + 6) % 7; // Monday-first
  const days = new Date(y, m + 1, 0).getDate();
  let cells = "";
  const weekLbl = [1, 2, 3, 4, 5, 6, 0].map((i) => new Date(2023, 0, i).toLocaleDateString(lang === "bm" ? "ms-MY" : "en-MY", { weekday: "short" }));
  cells += weekLbl.map((w) => `<div class="calCell calWeek">${esc(w)}</div>`).join("");
  for (let i = 0; i < startPad; i++) cells += `<div class="calCell off"></div>`;
  let mine = tasks;
  if (myOwner) mine = mine.filter((x) => x.owner_id === myOwner);
  if (filters.prio || filters.tag || filters.member) mine = mine.filter(matchesFilters);
  for (let d = 1; d <= days; d++) {
    const iso = [y, String(m + 1).padStart(2, "0"), String(d).padStart(2, "0")].join("-");
    const dayTasks = mine.filter((x) => x.deadline === iso);
    const isToday = iso === now().slice(0, 10);
    cells += `<div class="calCell ${isToday ? "today" : ""}"><b>${d}</b>${dayTasks.map((tk) =>
      `<span class="calTask ${tk.status === "done" ? "done" : ""} ${tk.priority === "urgent" ? "urgent" : ""}" title="${esc(tk.title)}">${tk.status === "done" ? "✓ " : ""}${esc(tk.title)}</span>`).join("")}</div>`;
  }
  $("#calGrid").innerHTML = cells;
}
$("#calPrev").onclick = () => { calMonth = calMonth || { y: new Date().getFullYear(), m: new Date().getMonth() }; calMonth.m--; if (calMonth.m < 0) { calMonth.m = 11; calMonth.y--; } renderCalendar(); };
$("#calNext").onclick = () => { calMonth = calMonth || { y: new Date().getFullYear(), m: new Date().getMonth() }; calMonth.m++; if (calMonth.m > 11) { calMonth.m = 0; calMonth.y++; } renderCalendar(); };

function renderTimeline() {
  let mine = tasks;
  if (myOwner) mine = mine.filter((x) => x.owner_id === myOwner);
  if (filters.prio || filters.tag || filters.member) mine = mine.filter(matchesFilters);
  const dated = mine.filter((x) => x.deadline);
  if (!dated.length) { $("#tlGrid").innerHTML = `<div class="empty">${t("emptyFiltered")}</div>`; return; }
  const today0 = today();
  const min = dated.reduce((mn, x) => {
    const c = new Date(String(x.created_at || x.deadline) + (String(x.created_at || "").length === 10 ? "T00:00:00" : ""));
    const d = new Date(x.deadline + "T00:00:00");
    return c < mn ? c : (d < mn ? d : mn);
  }, today0);
  const max = dated.reduce((mx, x) => new Date(x.deadline + "T00:00:00") > mx ? new Date(x.deadline + "T00:00:00") : mx, today0);
  const span = Math.max(1, Math.round((max - min) / 86400000) + 2);
  const pct = (date) => Math.min(100, Math.max(0, (Math.round((date - min) / 86400000)) / span * 100));
  const rows = dated.map((tk) => {
    const c = new Date(String(tk.created_at || tk.deadline) + (String(tk.created_at || "").length === 10 ? "T00:00:00" : ""));
    const start = c < min ? min : c;
    const left = pct(start), width = Math.max(2, pct(new Date(tk.deadline + "T00:00:00")) - left);
    const mem = members.find((m) => m.id === tk.owner_id);
    return `<div class="tlRow">
      <span class="tlLabel">${esc(tk.title)}${prioFlag(tk.priority)}</span>
      <div class="tlTrack"><i class="tlBar ${tk.status} ${tk.priority === "urgent" ? "urgent" : ""}" style="left:${left}%;width:${width}%"></i>
        ${tk.status !== "done" ? `<i class="tlToday" style="left:${pct(today0)}%"></i>` : ""}</div>
      <span class="tlDate">${fmtDate(tk.deadline)}</span>
    </div>`;
  }).join("");
  const months = Math.ceil(span / 30);
  const ticks = Array.from({ length: Math.min(6, Math.max(2, months)) }, (_, i) => {
    const d = new Date(min); d.setDate(d.getDate() + Math.round(span * i / Math.min(6, Math.max(2, months))));
    return `<span style="left:${pct(d)}%">${d.toLocaleDateString(lang === "bm" ? "ms-MY" : "en-MY", { day: "numeric", month: "short" })}</span>`;
  }).join("");
  // milestone diamonds on their due dates
  const diamonds = milestones.filter((m) => m.due).map((m) => {
    const p = pct(new Date(m.due + "T00:00:00"));
    if (p <= 0 || p >= 100) return "";
    return `<i class="tlDia ${msProgress(m).pct === 100 ? "done" : ""}" style="left:${p}%" title="${esc(m.name)}"></i>`;
  }).join("");
  $("#tlGrid").innerHTML = `<div class="tlRow tlHead"><span class="tlLabel"></span><div class="tlTrack tlTicks">${ticks}</div><span class="tlDate"></span></div>` +
    (diamonds ? `<div class="tlRow tlMs"><span class="tlLabel">${t("milestonesTitle")}</span><div class="tlTrack">${diamonds}</div><span class="tlDate"></span></div>` : "") + rows;
}

// ---------- Workload view ----------
// Effort S=2h M=4h L=8h; a task's effort is spread evenly over the days from today to its deadline.
const EFFORT_H = { S: 2, M: 4, L: 8 };
function renderWorkload() {
  const DAYS = 14;
  let mine = tasks;
  if (filters.member) mine = mine.filter((x) => x.owner_id === filters.member);
  const today0 = today();
  const dayISO = (i) => { const d = new Date(today0); d.setDate(d.getDate() + i); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-"); };
  // load per member per day, in hours
  const load = {};
  for (const tk of mine) {
    if (tk.status === "done") continue;
    const h = EFFORT_H[tk.effort] || 2; // unestimated tasks count as S
    let daysLeft = tk.deadline ? daysUntil(tk.deadline) : null;
    if (daysLeft === null || daysLeft < 0) daysLeft = 0;
    const span = Math.min(daysLeft + 1, DAYS); // spread over remaining days, capped at the window
    if (span <= 0) continue;
    const per = h / span;
    for (let i = 0; i < span; i++) {
      const key = (tk.owner_id || "none") + "|" + i;
      load[key] = (load[key] || 0) + per;
    }
  }
  let html = `<div class="wlRow wlHead"><span class="wlName"></span>${Array.from({ length: DAYS }, (_, i) =>
    `<span class="wlDay">${new Date(dayISO(i) + "T00:00:00").toLocaleDateString(lang === "bm" ? "ms-MY" : "en-MY", { day: "numeric" })}</span>`).join("")}</div>`;
  for (const m of members) {
    const cells = Array.from({ length: DAYS }, (_, i) => {
      const h = load[m.id + "|" + i] || 0;
      const cls = h > 8 ? "over" : h > 5 ? "busy" : "";
      return `<span class="wlCell ${cls}" title="${Math.round(h * 10) / 10}h">${h ? Math.round(h) + "h" : ""}</span>`;
    }).join("");
    const total = Array.from({ length: DAYS }, (_, i) => load[m.id + "|" + i] || 0).reduce((a, b) => a + b, 0);
    html += `<div class="wlRow">${avatar(m)}<span class="wlName">${esc(m.name)} <small>${Math.round(total)}h</small></span><div class="wlTrack">${cells}</div></div>`;
  }
  $("#wlGrid").innerHTML = html || `<div class="empty">${t("noMembers")}</div>`;
}

// re-render whichever view is active when data changes
function renderActiveView() {
  if (curView === "list") renderList();
  else if (curView === "calendar") renderCalendar();
  else if (curView === "timeline") renderTimeline();
  else if (curView === "workload") renderWorkload();
}

// ---------- Priority, tags & filters ----------
const PRIOS = ["urgent", "high", "normal", "low"];
const TAGS = ["report", "slides", "research", "coding", "other"];
let filters = { prio: "", tag: "", member: "" };
const prioFlag = (p) => p && p !== "normal" ? `<span class="pFlag ${p}" title="${t("prio_" + p)}">⚑</span>` : "";
const tagChips = (tags) => (Array.isArray(tags) && tags.length ? tags.map((x) => `<span class="tTag">${esc(x)}</span>`).join("") : "");
const matchesFilters = (task) => {
  if (filters.prio && (task.priority || "normal") !== filters.prio) return false;
  if (filters.tag && !(Array.isArray(task.tags) && task.tags.includes(filters.tag))) return false;
  if (filters.member && task.owner_id !== filters.member) return false;
  return true;
};
function applyFiltersUI() {
  const fb = $("#filterBar");
  if (!fb) return;
  fb.classList.toggle("hidden", viewOnly);
  // member filter options follow the board's members
  const sel = $("#filterMember");
  const cur = sel.value;
  sel.innerHTML = `<option value="">${t("allMembers")}</option>` + members.map((m) => `<option value="${m.id}" ${m.id === cur ? "selected" : ""}>${esc(m.name)}</option>`).join("");
}
function renderTagsEditor(el, task) {
  el.innerHTML = TAGS.map((x) => `<label class="tgPick"><input type="checkbox" data-tag="${x}" ${Array.isArray(task.tags) && task.tags.includes(x) ? "checked" : ""} /><span>${t("tag_" + x)}</span></label>`).join("");
}
// ---------- AI weekly summary ----------
async function runWeekly() {
  openDialogSel("#weeklyDialog");
  $("#weeklyStatus").textContent = t("weeklyReading");
  $("#weeklyResult").innerHTML = "";
  $("#weeklyCopy").classList.add("hidden");
  const weekAgo = Date.now() - 7 * 86400000;
  const recent = activity.filter((a) => new Date(a.at) >= weekAgo);
  try {
    const r = await fetch("/api/breakdown", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "weekly", lang,
        board: { name: groupName, due_date: groupMeta.due || null, today: now().slice(0, 10) },
        members: members.map((m) => m.name),
        activity: recent.map((a) => ({ who: a.who, what: a.what, task: a.task, at: a.at })),
        tasks: tasks.map((x) => ({
          title: x.title, owner: members.find((m) => m.id === x.owner_id)?.name || null,
          status: x.status, deadline: x.deadline || null, priority: x.priority || null,
        })),
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || t("aiError"));
    $("#weeklyStatus").textContent = "";
    const secs = [["✅", "weeklyDoneL", j.done], ["📊", "weeklyProgL", j.progress], ["⚠️", "weeklyRiskL", j.risks], ["🎯", "weeklyNextL", j.next]];
    $("#weeklyResult").innerHTML = secs.filter(([, , v]) => v).map(([icon, lbl, v]) => `<div class="wkRow">
        <b>${icon} ${t(lbl)}</b>
        <p>${esc(v)}</p>
      </div>`).join("");
    $("#weeklyCopy").classList.remove("hidden");
    window.__weeklyText = secs.filter(([, , v]) => v).map(([, lbl, v]) => `${t(lbl)}: ${v}`).join("\n\n");
  } catch (err) { $("#weeklyStatus").textContent = err.message; }
}
async function copyWeekly() {
  const text = `${t("weeklyTitle")} — ${groupName}\n\n${window.__weeklyText || ""}`;
  try { await navigator.clipboard.writeText(text); toast(t("digestCopied")); }
  catch { prompt(t("copyThisLink"), text); }
}

// ---------- Shared group notes ----------
// One markdown-ish doc per board, live-updated. Rendered read-only with an Edit toggle.
// ---------- Shared group notes ----------
let notesText = "", notesEditing = false, notesSaving = null;
const notesDoc = () => doc(fdb, "groups", groupId, "notes", "main");
function mdRender(src) {
  // escape first, then apply a tiny safe markdown subset: # headings, **bold**, - lists, links, ``` blocks
  const esc1 = esc(src);
  const blocks = esc1.split(/```/);
  return blocks.map((block, i) => i % 2
    ? `<pre class="mdPre">${block.trim()}</pre>`
    : block.split(/\n{2,}/).map((para) => {
        const lines = para.split("\n").filter(Boolean);
        if (!lines.length) return "";
        if (/^# /.test(lines[0])) return `<h3>${lines[0].slice(2)}</h3>` + lines.slice(1).join("<br>");
        if (lines.every((l) => /^- /.test(l))) return `<ul>${lines.map((l) => `<li>${l.slice(2)}</li>`).join("")}</ul>`;
        return `<p>${lines.join("<br>")}</p>`;
      }).join("")
      .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>')
  ).join("");
}
function renderNotes() {
  $("#notesView").innerHTML = notesText ? mdRender(notesText) : `<div class="empty">${t("notesEmpty")}</div>`;
  $("#notesText").value = notesText;
  document.querySelector(".notesEditWrap").classList.toggle("editing", notesEditing);
  $("#notesEditBtn").textContent = notesEditing ? t("notesDone") : t("notesEdit");
}
function watchNotes() {
  onSnapshot(notesDoc(), (snap) => {
    const data = snap.exists() ? snap.data() : {};
    // don't clobber the textarea while this user is typing; refresh the rendered view only
    if (!notesEditing) {
      notesText = data.text || "";
      $("#notesView").innerHTML = notesText ? mdRender(notesText) : `<div class="empty">${t("notesEmpty")}</div>`;
    } else notesRemote = data.text || ""; // remember what others changed; warn on save
  }, () => {});
}
let notesRemote = null;
async function saveNotes() {
  const local = $("#notesText").value;
  // warn if someone else saved while we were editing (before overwriting their text)
  if (notesEditing && notesRemote != null && notesRemote !== local && notesRemote !== notesText) {
    if (!confirm(t("notesConflict"))) return; // user re-reads and decides
  }
  notesText = local;
  notesRemote = null;
  try { await setDoc(notesDoc(), { text: notesText.slice(0, 60000), updated_at: now() }); } catch {}
}
function notesInput() {
  clearTimeout(notesSaving);
  notesSaving = setTimeout(saveNotes, 1200); // autosave debounce
}

// ---------- Duplicate board / save as template ----------
async function duplicateBoard() {
  $("#moreMenu").removeAttribute("open");
  const name = prompt(t("dupNamePrompt"), `${groupName} (2)`);
  if (!name) return;
  const keepProgress = confirm(t("dupKeepProgress"));
  try {
    // read everything we need in parallel
    const [ms, ts, miles] = await Promise.all([
      getDocs(query(col(groupId, "members"), orderBy("order"))),
      getDocs(query(col(groupId, "tasks"), orderBy("created_at"))),
      getDocs(query(col(groupId, "milestones"), orderBy("order"))),
    ]);
    const g = await addDoc(collection(fdb, "groups"), {
      name: name.trim(), subject: groupMeta.subject || "", due_date: null, created_at: now(),
      has_review: !!groupMeta.has_review, automations: groupMeta.automations || {},
      brief_text: groupMeta.brief_text || "", rubric_text: groupMeta.rubric_text || "",
    });
    const b = writeBatch(fdb);
    // members: new ids, keep order + names; map old->new
    const memberMap = {};
    let order = 0;
    ms.docs.forEach((d) => {
      const data = d.data();
      const newId = doc(col(g.id, "members")).id;
      memberMap[d.id] = newId;
      b.set(doc(fdb, "groups", g.id, "members", newId), { name: data.name, order: data.order ?? order });
      order += 1;
    });
    // milestones: new ids, map old->new
    const msMap = {};
    miles.docs.forEach((d) => {
      const data = d.data();
      const newId = doc(col(g.id, "milestones")).id;
      msMap[d.id] = newId;
      b.set(doc(fdb, "groups", g.id, "milestones", newId), { name: data.name, due: null, order: data.order ?? 0 });
    });
    // tasks: two passes (ids first, then remap depends_on)
    const taskIds = ts.docs.map(() => doc(col(g.id, "tasks")).id);
    const taskMap = {};
    ts.docs.forEach((d, i) => { taskMap[d.id] = taskIds[i]; });
    ts.docs.forEach((d, i) => {
      const x = d.data();
      b.set(doc(fdb, "groups", g.id, "tasks", taskIds[i]), {
        title: x.title, owner_id: x.owner_id ? (memberMap[x.owner_id] || null) : null,
        deadline: null, status: keepProgress ? x.status : "todo",
        priority: x.priority || null, tags: Array.isArray(x.tags) ? x.tags : [], effort: x.effort || null,
        milestone_id: x.milestone_id ? (msMap[x.milestone_id] || null) : null,
        depends_on: x.depends_on ? (taskMap[x.depends_on] || null) : null,
        checklist: Array.isArray(x.checklist) ? x.checklist.map((c) => ({ ...c, done: keepProgress ? c.done : false })) : [],
        links: Array.isArray(x.links) ? x.links : [],
        created_at: new Date(Date.now() + i).toISOString(), updated_at: serverTimestamp(), updated_by: null,
      });
    });
    await b.commit();
    await rememberBoard(g.id, name.trim(), groupMeta.subject || "", "");
    toast(t("dupDone"));
    location.href = `?g=${g.id}`;
  } catch (err) { alert(err.message); }
}

// ---------- AI helper in notes ----------
// ---------- AI helper in notes ----------
let notesSel = null; // {start, end} of the current selection in the notes textarea
$("#notesText").addEventListener("select", () => {
  const el = $("#notesText");
  notesSel = el.selectionStart !== el.selectionEnd ? { start: el.selectionStart, end: el.selectionEnd } : null;
  updateNotesAIBar();
});
$("#notesText").addEventListener("scroll", updateNotesAIBar);
function updateNotesAIBar() {
  const bar = $("#notesAI");
  if (!bar) return;
  if (!notesSel || !notesEditing) { bar.classList.add("hidden"); return; }
  bar.classList.remove("hidden");
}
async function notesAI(action) {
  const el = $("#notesText");
  if (!notesSel) return;
  const selected = el.value.slice(notesSel.start, notesSel.end);
  if (!selected.trim()) return;
  const bar = $("#notesAI");
  bar.classList.add("busy");
  try {
    if (action === "tasks") {
      // turn the selection into tasks via the existing breakdown mode
      const r = await fetch("/api/breakdown", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: selected.slice(0, 12000), members: members.map((m) => m.name), dueDate: groupMeta.due || null, today: now().slice(0, 10), lang }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || t("aiError"));
      // store as a pending preview for the AI dialog flow: simplest is to open the AI dialog prefilled
      $("#aiText").value = selected;
      openDialogSel("#aiDialog");
      $("#aiStatus").textContent = t("aiNeedFile");
      toast(t("notesAITasks"));
    } else {
      const r = await fetch("/api/breakdown", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "notes", action, text: selected, lang }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || t("aiError"));
      el.value = el.value.slice(0, notesSel.start) + j.text + el.value.slice(notesSel.end);
      notesSel = { start: notesSel.start, end: notesSel.start + j.text.length };
      notesInput(); // autosave
    }
  } catch (err) { toast(err.message); }
  finally { bar.classList.remove("busy"); }
}
$("#notesAI")?.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-nai]");
  if (btn) notesAI(btn.dataset.nai);
});
// ---------- Time tracking ----------
let timeTaskId = null, timeTick = null;
const msToClock = (ms) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};
const taskTime = (tk) => (tk.time_ms || 0) + (tk.timer_start ? Date.now() - new Date(tk.timer_start).getTime() : 0);
function timeElapsedUI() {
  const task = tasks.find((x) => x.id === timeTaskId);
  if (!task) return;
  $("#timeElapsed").textContent = msToClock(taskTime(task));
  const running = !!task.timer_start;
  $("#timeToggle").textContent = running ? t("timeStop") : t("timeStart");
}
function openTimeTrack(taskId) {
  const task = tasks.find((x) => x.id === taskId);
  if (!task) return;
  timeTaskId = taskId;
  $("#timeTask").textContent = `"${task.title}"`;
  $("#timeStatus").textContent = "";
  $("#timeManual").value = "";
  timeElapsedUI();
  openDialogSel("#timeDialog");
  clearInterval(timeTick);
  timeTick = setInterval(() => { if ($("#timeDialog").open) timeElapsedUI(); }, 1000);
}
$("#timeDialog").addEventListener("close", () => clearInterval(timeTick));
async function toggleTimer() {
  const task = tasks.find((x) => x.id === timeTaskId);
  if (!task) return;
  try {
    if (task.timer_start) {
      // stop: bank the elapsed time
      const gained = Date.now() - new Date(task.timer_start).getTime();
      await updateDoc(doc(col(groupId, "tasks"), timeTaskId), { time_ms: (task.time_ms || 0) + gained, timer_start: null, time_by: myOwner || null, updated_at: serverTimestamp(), updated_by: myOwner || null });
      toast(t("timeStopped") + " " + msToClock(gained));
    } else {
      if (task.status === "done") { $("#timeStatus").textContent = t("timeDoneTask"); return; }
      await updateDoc(doc(col(groupId, "tasks"), timeTaskId), { timer_start: now(), time_by: myOwner || null, updated_at: serverTimestamp(), updated_by: myOwner || null });
      toast(t("timeStarted"));
    }
    timeElapsedUI();
  } catch (err) { toast(t("saveErr")); }
}
async function addManualTime() {
  const task = tasks.find((x) => x.id === timeTaskId);
  const mins = parseInt($("#timeManual").value, 10);
  if (!task || !mins || mins < 1) { $("#timeStatus").textContent = t("timeBadManual"); return; }
  try {
    await updateDoc(doc(col(groupId, "tasks"), timeTaskId), { time_ms: (task.time_ms || 0) + mins * 60000, time_by: myOwner || null, updated_at: serverTimestamp(), updated_by: myOwner || null });
    $("#timeManual").value = "";
    timeElapsedUI();
    toast(`+${mins}m`);
  } catch (err) { toast(t("saveErr")); }
}
const memberTime = (memberId) => tasks.filter((x) => x.time_by === memberId).reduce((sum, x) => sum + (x.time_ms || 0), 0);

// ---------- Board automations ----------
// ---------- Board automations ----------
const msDoneSeen = new Set(); // milestone ids already celebrated (session)
function runDoneAutomations(doneTask) {
  const au = groupMeta.automations || {};
  // 1. notify whoever was waiting on this task
  if (au.notifyDep) {
    const dependents = tasks.filter((x) => x.depends_on === doneTask.id && x.status !== "done");
    for (const dep of dependents) {
      const owner = members.find((m) => m.id === dep.owner_id);
      if (owner) fireNotif(t("auDepNotifT"), `"${dep.title}" ${t("auDepNotifB")} ("${doneTask.title}" done)`);
    }
    // also unblock hint via activity
    if (dependents.length) logActivity("assigned", dependents[0].title);
  }
  // 2. milestone celebration
  if (au.msCelebrate) {
    for (const m of milestones) {
      if (msDoneSeen.has(m.id) || m.id !== doneTask.milestone_id) continue;
      if (msProgress(m).pct === 100) {
        msDoneSeen.add(m.id);
        toast(`${m.name} ${t("msDone")}`);
        confetti(40);
        logActivity("created", `(milestone: ${m.name})`);
        // notify group via WhatsApp-style notification if enabled
        if (notifOn() && myOwner) fireNotif(t("milestonesTitle"), `${m.name} — ${t("msDone")}`);
      }
    }
  }
}
const overdueFlagged = new Set(); // task ids already auto-flagged (session)
function runOverdueAutomation() {
  if (!groupMeta.automations?.flagOverdue || !boardLoaded) return;
  for (const tk of tasks) {
    if (tk.status === "done" || overdueFlagged.has(tk.id)) continue;
    if (tk.deadline && daysUntil(tk.deadline) < 0 && tk.priority !== "urgent") {
      overdueFlagged.add(tk.id);
      updateDoc(doc(col(groupId, "tasks"), tk.id), { priority: "urgent", updated_at: serverTimestamp(), updated_by: null })
        .then(() => toast(`"${tk.title}" ${t("auOverdueToast")}`))
        .catch(() => {});
    }
  }
}

// ---------- Milestones ----------
// ---------- Milestones ----------
let milestones = [];
function watchMilestones() {
  onSnapshot(query(col(groupId, "milestones"), orderBy("order")), (snap) => {
    milestones = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    renderMilestoneBar();
    renderActiveView(); // timeline diamonds
  }, () => {});
}
function msProgress(m) {
  const linked = tasks.filter((x) => x.milestone_id === m.id);
  const done = linked.filter((x) => x.status === "done").length;
  return { done, total: linked.length, pct: linked.length ? Math.round((done / linked.length) * 100) : 0 };
}
function renderMilestoneBar() {
  const bar = $("#milestoneBar");
  if (!bar) return;
  if (!milestones.length) { bar.classList.add("hidden"); return; }
  bar.classList.remove("hidden");
  bar.innerHTML = milestones.map((m) => {
    const { done, total, pct } = msProgress(m);
    const late = m.due && daysUntil(m.due) < 0 && pct < 100;
    return `<div class="msChip ${pct === 100 ? "done" : late ? "late" : ""}" data-ms="${m.id}">
      <b>${esc(m.name)}</b>
      <div class="msTrack"><i style="width:${pct}%"></i></div>
      <small>${done}/${total}${m.due ? " · " + fmtDate(m.due) : ""}</small>
    </div>`;
  }).join("");
}
function openMilestones() {
  renderMsList();
  $("#msName").value = ""; $("#msDue").value = ""; $("#msStatus").textContent = "";
  openDialogSel("#milestonesDialog");
}
function renderMsList() {
  $("#msList").innerHTML = milestones.length ? milestones.map((m) => {
    const { done, total } = msProgress(m);
    return `<div class="msRow">
      <b>${esc(m.name)}</b>
      <small>${esc(m.due || "")} · ${done}/${total}</small>
      <button class="ghost small" data-ms-del="${m.id}" aria-label="${t("msDelete")}">✕</button>
    </div>`;
  }).join("") : `<div class="empty">${t("msNone")}</div>`;
}
async function addMilestone() {
  const name = $("#msName").value.trim();
  if (!name) { $("#msStatus").textContent = t("msNeedName"); return; }
  const order = milestones.reduce((mx, m) => Math.max(mx, m.order ?? 0), 0);
  try {
    await addDoc(col(groupId, "milestones"), { name: name.slice(0, 100), due: $("#msDue").value || null, order: order + 1 });
    $("#msName").value = ""; $("#msDue").value = "";
  } catch (err) { $("#msStatus").textContent = t("saveErr"); }
}
async function delMilestone(id) {
  // unlink tasks from it first
  const b = writeBatch(fdb);
  b.delete(doc(col(groupId, "milestones"), id));
  tasks.filter((x) => x.milestone_id === id).forEach((x) => b.update(doc(col(groupId, "tasks"), x.id), { milestone_id: null }));
  try { await b.commit(); } catch (err) { toast(t("saveErr")); }
}

// ---------- Global search (Ctrl+K) ----------
// ---------- Global search (Ctrl+K) ----------
let searchBoards = null; // cache of fetched cross-board tasks
function openSearch() {
  openDialogSel("#searchDialog");
  $("#searchInput").value = "";
  $("#searchResults").innerHTML = "";
  $("#searchStatus").textContent = "";
  $("#searchInput").focus();
}
document.addEventListener("keydown", (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    openSearch();
  }
});
function localSearch(q) {
  const ql = q.toLowerCase();
  const hits = [];
  if (!groupId) return hits;
  for (const tk of tasks) {
    if (String(tk.title || "").toLowerCase().includes(ql)) hits.push({ board: groupName, href: location.href, kind: "task", text: tk.title });
  }
  for (const c of allComments) {
    if (String(c.text || "").toLowerCase().includes(ql)) {
      const tk = tasks.find((x) => x.id === c.task_id);
      hits.push({ board: groupName, href: location.href, kind: "comment", text: `${c.who}: ${c.text}`, task: tk?.title });
    }
  }
  if (notesText && notesText.toLowerCase().includes(ql)) {
    const idx = notesText.toLowerCase().indexOf(ql);
    const snip = notesText.slice(Math.max(0, idx - 40), idx + 60).replace(/\n/g, " ");
    hits.push({ board: groupName, href: location.href, kind: "note", text: snip });
  }
  return hits;
}
async function crossBoardSearch(q) {
  if (!searchBoards) {
    const boards = await getMyBoards();
    const out = [];
    for (const b of boards.slice(0, 12)) {
      if (b.id === groupId) continue;
      try {
        const ts = await getDocs(query(collection(fdb, "groups", b.id, "tasks")));
        ts.forEach((d) => out.push({ board: b.name, href: `?g=${encodeURIComponent(b.id)}`, kind: "task", text: d.data().title }));
      } catch {}
    }
    searchBoards = out;
  }
  const ql = q.toLowerCase();
  return searchBoards.filter((r) => String(r.text || "").toLowerCase().includes(ql));
}
let searchTimer;
$("#searchInput").addEventListener("input", (e) => {
  const q = e.target.value.trim();
  clearTimeout(searchTimer);
  if (q.length < 2) { $("#searchResults").innerHTML = ""; $("#searchStatus").textContent = ""; return; }
  $("#searchStatus").textContent = t("searching");
  searchTimer = setTimeout(async () => {
    const local = localSearch(q);
    let cross = [];
    if (q.length >= 3) cross = await crossBoardSearch(q).catch(() => []);
    $("#searchStatus").textContent = "";
    const all = [...local, ...cross];
    $("#searchResults").innerHTML = all.length ? all.slice(0, 30).map((r) => `<a class="srRow" href="${r.href}">
        <span class="srKind ${r.kind}">${r.kind === "task" ? "📋" : r.kind === "comment" ? "💬" : "📝"}</span>
        <span class="srText">${esc(r.text)}</span>
        <span class="srBoard">${esc(r.board)}</span>
      </a>`).join("") : `<div class="empty">${t("searchNone")}</div>`;
  }, 250);
});

// ---------- Notifications inbox ----------
// Items from the activity log + comments since last seen, relevant to me:
// @mentions, comments on my tasks, tasks assigned to me, status changes on my tasks.
// ---------- Notifications inbox ----------
const seenKey = () => "gk_seen_" + groupId;
function myNotifs() {
  if (!myOwner) return [];
  const seen = lsGet(seenKey());
  const since = seen ? new Date(seen) : new Date(Date.now() - 7 * 86400000); // default: last week
  const out = [];
  for (const a of activity) {
    if (new Date(a.at) < since) continue;
    const actorId = members.find((m) => m.name === a.who)?.id;
    if (actorId === myOwner) continue; // my own actions aren't notifications
    const tk = tasks.find((x) => x.title === a.task);
    const isMine = tk && tk.owner_id === myOwner;
    if (a.what === "assigned" && isMine) out.push({ icon: "👤", text: `${a.who} ${t("act_assigned", a)}`, at: a.at });
    else if ((a.what === "moved" || a.what === "done" || a.what === "reopened") && isMine) out.push({ icon: a.what === "done" ? "✅" : "↔️", text: `${a.who} ${t("act_" + a.what, a)}`, at: a.at });
  }
  for (const c of allComments) {
    if (new Date(c.at) < since) continue;
    const actorId = members.find((m) => m.name === c.who)?.id;
    if (actorId === myOwner) continue;
    const tk = tasks.find((x) => x.id === c.task_id);
    if (!tk || tk.owner_id !== myOwner) {
      // still notify if I'm @mentioned
      if (!commentMentions(c.text).some((n) => members.find((m) => m.id === myOwner)?.name.toLowerCase().includes(n))) continue;
    }
    out.push({ icon: "💬", text: `${c.who}: ${c.text.slice(0, 60)}`, at: c.at });
  }
  return out.sort((x, y) => new Date(y.at) - new Date(x.at)).slice(0, 20);
}
function renderNotifs() {
  const dot = $("#notifDot"), list = $("#notifList");
  if (!dot || !list) return;
  const items = groupId ? myNotifs() : [];
  dot.classList.toggle("hidden", !items.length);
  dot.textContent = items.length > 9 ? "9+" : String(items.length);
  list.innerHTML = items.length ? items.map((n) => `<div class="ntfRow">
      <span>${n.icon}</span><p>${esc(n.text)}</p><small>${esc(relWhen(new Date(n.at)))}</small>
    </div>`).join("") : `<div class="empty">${t("notifEmpty")}</div>`;
}
// mark seen when the panel opens
$("#notifPanel").addEventListener("toggle", () => {
  if ($("#notifPanel").open) { lsSet(seenKey(), now()); renderNotifs(); }
});
document.addEventListener("click", (e) => { const np = $("#notifPanel"); if (np?.open && !np.contains(e.target)) np.removeAttribute("open"); });

// ---------- Link attachments ----------
// ---------- Link attachments ----------
let linksTaskId = null;
const faviconOf = (url) => {
  try { const host = new URL(url).hostname; return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=32`; }
  catch { return null; }
};
function renderLinks() {
  const task = tasks.find((x) => x.id === linksTaskId);
  if (!task) return;
  const links = Array.isArray(task.links) ? task.links : [];
  $("#linksList").innerHTML = links.length ? links.map((l, i) => {
    const fav = faviconOf(l.url);
    return `<div class="lnkRow">
      ${fav ? `<img src="${esc(fav)}" alt="" width="16" height="16" loading="lazy" />` : `<span>🔗</span>`}
      <a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.title || l.url)}</a>
      <button class="ghost small" data-lnk-del="${i}" aria-label="${t("linkRemove")}">✕</button>
    </div>`;
  }).join("") : `<div class="empty">${t("linksNone")}</div>`;
}
function openLinks(taskId) {
  const task = tasks.find((x) => x.id === taskId);
  if (!task) return;
  linksTaskId = taskId;
  $("#linksTask").textContent = `"${task.title}"`;
  $("#linkTitle").value = ""; $("#linkUrl").value = "";
  $("#linksStatus").textContent = "";
  renderLinks();
  openDialogSel("#linksDialog");
}
async function addLink() {
  const task = tasks.find((x) => x.id === linksTaskId);
  if (!task) return;
  const url = $("#linkUrl").value.trim();
  let title = $("#linkTitle").value.trim();
  if (!/^https?:\/\/.+\..+/.test(url)) { $("#linksStatus").textContent = t("linkBadUrl"); return; }
  if (!title) {
    try { title = new URL(url).hostname.replace(/^www\./, ""); } catch { title = url; }
  }
  const links = [...(Array.isArray(task.links) ? task.links : []), { title: title.slice(0, 100), url: url.slice(0, 500) }];
  try {
    await updateDoc(doc(col(groupId, "tasks"), linksTaskId), { links, updated_at: serverTimestamp(), updated_by: myOwner || null });
    task.links = links;
    $("#linkTitle").value = ""; $("#linkUrl").value = ""; $("#linksStatus").textContent = "";
    renderLinks();
    toast(t("linkAdded"));
  } catch (err) { $("#linksStatus").textContent = t("saveErr"); }
}
async function removeLink(i) {
  const task = tasks.find((x) => x.id === linksTaskId);
  if (!task || !Array.isArray(task.links)) return;
  const links = task.links.filter((_, idx) => idx !== i);
  try {
    await updateDoc(doc(col(groupId, "tasks"), linksTaskId), { links, updated_at: serverTimestamp(), updated_by: myOwner || null });
    task.links = links;
    renderLinks();
  } catch (err) { toast(t("saveErr")); }
}

// ---------- Task dependencies (waiting on) ----------
// ---------- Task dependencies (waiting on) ----------
let depsTaskId = null;
function openDeps(taskId) {
  const task = tasks.find((x) => x.id === taskId);
  if (!task) return;
  depsTaskId = taskId;
  $("#depsTask").textContent = `"${task.title}"`;
  $("#depsStatus").textContent = "";
  $("#depsSelect").innerHTML = `<option value="">${t("depsNone")}</option>` +
    tasks.filter((x) => x.id !== taskId).map((x) => `<option value="${x.id}" ${x.id === task.depends_on ? "selected" : ""}>${esc(x.title)}</option>`).join("");
  openDialogSel("#depsDialog");
}
async function saveDeps() {
  const task = tasks.find((x) => x.id === depsTaskId);
  if (!task) return;
  const depId = $("#depsSelect").value || null;
  // no cycles: a task cannot (transitively) wait on itself
  if (depId) {
    let cur = tasks.find((x) => x.id === depId), hops = 0;
    while (cur?.depends_on && hops < 50) {
      if (cur.depends_on === depsTaskId) { $("#depsStatus").textContent = t("depsCycle"); return; }
      cur = tasks.find((x) => x.id === cur.depends_on);
      hops++;
    }
  }
  try {
    await updateDoc(doc(col(groupId, "tasks"), depsTaskId), { depends_on: depId, updated_at: serverTimestamp(), updated_by: myOwner || null });
    $("#depsDialog").close();
    toast(t("depsSaved"));
  } catch (err) { $("#depsStatus").textContent = t("saveErr"); }
}

// ---------- Task comments with @mentions ----------
let commentsTaskId = null, allComments = [], taskCommentCounts = {};
const commentMentions = (text) => (String(text || "").match(/@[\w\- .]{2,30}/gi) || []).map((s) => s.slice(1).trim().toLowerCase());
function watchComments() {
  onSnapshot(query(col(groupId, "comments"), orderBy("at")), (snap) => {
    allComments = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    const counts = {};
    for (const c of allComments) if (c.task_id) counts[c.task_id] = (counts[c.task_id] || 0) + 1;
    taskCommentCounts = counts;
    renderComments(); // refresh the open dialog's list, if open
    render(); // refresh the count chips on cards
    renderNotifs();
  }, () => {});
}
function renderComments() {
  const wrap = $("#commentsList");
  if (!wrap || !commentsTaskId) return;
  const list = allComments.filter((c) => c.task_id === commentsTaskId).slice(-50);
  wrap.innerHTML = list.length ? list.map((c) => `<div class="cRow">
      <b class="cWho">${esc(c.who || t("someone"))}</b>
      <span class="cWhen">${esc(relWhen(new Date(c.at)))}</span>
      <p class="cText">${esc(c.text).replace(/@([\w\- .]{2,30})/gi, "<b>@$1</b>")}</p>
    </div>`).join("") : `<div class="empty">${t("noComments")}</div>`;
  wrap.scrollTop = wrap.scrollHeight;
}
function openComments(taskId) {
  const task = tasks.find((x) => x.id === taskId);
  if (!task) return;
  commentsTaskId = taskId;
  $("#commentsTitle").textContent = task.title;
  $("#commentText").value = "";
  document.querySelector("#commentsDialog .commentForm").classList.toggle("hidden", viewOnly);
  renderComments();
  openDialogSel("#commentsDialog");
}
async function sendComment() {
  const text = $("#commentText").value.trim();
  if (!text || !commentsTaskId) return;
  const who = myOwner ? members.find((m) => m.id === myOwner)?.name : null;
  const mentioned = commentMentions(text)
    .map((n) => members.find((m) => m.name.toLowerCase().includes(n) || n.includes(m.name.toLowerCase())))
    .filter(Boolean);
  try {
    await addDoc(col(groupId, "comments"), { task_id: commentsTaskId, text: text.slice(0, 500), who: who || t("someone"), at: now() });
    $("#commentText").value = "";
    if (myOwner && mentioned.some((m) => m.id === myOwner)) toast(t("mentionedYou"));
  } catch (err) { toast(t("saveErr")); }
}

// ---------- Meeting minutes -> task updates ----------
let minutesPlan = null; // {create:[], move:[], reassign:[]} with per-item "keep" flags
async function runMinutes() {
  const text = $("#minutesText").value.trim();
  if (!text) { $("#minutesStatus").textContent = t("minutesNeed"); return; }
  $("#minutesGo").disabled = true;
  $("#minutesStatus").textContent = t("minutesReading");
  $("#minutesPreview").innerHTML = "";
  $("#minutesApply").classList.add("hidden");
  try {
    const r = await fetch("/api/breakdown", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "minutes", board: { name: groupName }, text: text.slice(0, 16000), lang,
        members: members.map((m) => m.name),
        tasks: tasks.map((x) => ({ id: x.id, title: x.title, owner: members.find((m) => m.id === x.owner_id)?.name || null, status: x.status, deadline: x.deadline || null })),
      }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || t("aiError"));
    minutesPlan = {
      create: (j.create || []).map((x) => ({ ...x, keep: true, owner_id: byName(x.owner) })),
      move: (j.move || []).filter((x) => tasks.some((tk) => tk.id === x.task_id)).map((x) => ({ ...x, keep: true })),
      reassign: (j.reassign || []).filter((x) => tasks.some((tk) => tk.id === x.task_id)).map((x) => ({ ...x, keep: true, owner_id: byName(x.owner) })),
    };
    const n = minutesPlan.create.length + minutesPlan.move.length + minutesPlan.reassign.length;
    if (!n) { $("#minutesStatus").textContent = t("minutesNone"); return; }
    $("#minutesStatus").textContent = "";
    renderMinutesPreview();
    $("#minutesApply").classList.remove("hidden");
  } catch (err) { $("#minutesStatus").textContent = err.message; }
  finally { $("#minutesGo").disabled = false; }
}
function renderMinutesPreview() {
  const statusLbl = { todo: t("colTodo"), doing: t("colDoing"), review: t("colReview"), done: t("colDone") };
  const row = (i, group, label) => `<label class="clRow"><input type="checkbox" data-min="${group}:${i}" ${minutesPlan[group][i].keep ? "checked" : ""} /><span>${label}</span></label>`;
  let html = "";
  minutesPlan.create.forEach((x, i) => html += row(i, "create", `+ ${esc(x.title)}${x.owner_id ? ` — ${esc(x.owner)}` : ""}`));
  minutesPlan.move.forEach((x, i) => { const tk = tasks.find((y) => y.id === x.task_id); html += row(i, "move", `→ "${esc(tk?.title || "?")}" : ${statusLbl[x.status]}`); });
  minutesPlan.reassign.forEach((x, i) => { const tk = tasks.find((y) => y.id === x.task_id); html += row(i, "reassign", `👤 "${esc(tk?.title || "?")}" → ${esc(x.owner || "?")}`); });
  $("#minutesPreview").innerHTML = html || `<div class="empty">${t("minutesNone")}</div>`;
}
$("#minutesPreview").addEventListener("change", (e) => {
  const el = e.target.closest("[data-min]"); if (!el || !minutesPlan) return;
  const [group, i] = el.dataset.min.split(":");
  minutesPlan[group][+i].keep = el.checked;
});
async function applyMinutes() {
  if (!minutesPlan) return;
  const b = writeBatch(fdb);
  minutesPlan.create.filter((x) => x.keep).forEach((x, i) => b.set(doc(col(groupId, "tasks")), {
    title: x.title, owner_id: x.owner_id || null, deadline: validDate(x.deadline), status: "todo",
    created_at: new Date(Date.now() + i).toISOString(), updated_at: serverTimestamp(), updated_by: myOwner || null,
  }));
  minutesPlan.move.filter((x) => x.keep).forEach((x) => b.update(doc(col(groupId, "tasks"), x.task_id), { status: x.status, updated_at: serverTimestamp(), updated_by: myOwner || null }));
  minutesPlan.reassign.filter((x) => x.keep && x.owner_id).forEach((x) => b.update(doc(col(groupId, "tasks"), x.task_id), { owner_id: x.owner_id, updated_at: serverTimestamp(), updated_by: myOwner || null }));
  try { await b.commit(); } catch (err) { $("#minutesStatus").textContent = t("boardSaveErr") + err.message; return; }
  $("#minutesDialog").close();
  minutesPlan = null;
  $("#minutesText").value = ""; $("#minutesPreview").innerHTML = ""; $("#minutesStatus").textContent = "";
  $("#minutesApply").classList.add("hidden");
  toast(t("minutesApplied"));
  logActivity("created", "(from minutes)");
}

// ---------- Anonymous "I'm stuck" flag ----------
// Anonymous by design: the signal doc stores no member id, only the task and a note.
// Everyone sees "someone is stuck" and can help without anyone losing face.
let stuckSignals = [];
const stuckDoc = () => doc(fdb, "groups", groupId, "signals", "stuck");
function watchStuckSignals() {
  onSnapshot(stuckDoc(), (snap) => {
    stuckSignals = snap.exists() ? (snap.data().items || []) : [];
    renderStuckBanner();
  }, () => {});
}
function renderStuckBanner() {
  const open = stuckSignals.filter((s) => !s.resolved);
  const bar = $("#stuckBanner");
  if (!bar) return;
  if (!open.length) { bar.classList.add("hidden"); return; }
  const mine = myOwner && open.some((s) => s.hidden_from === myOwner);
  if (mine) { bar.classList.add("hidden"); return; } // don't show your own anonymous signal back to you
  const first = open[0];
  bar.innerHTML = `<span>🤫 ${t("stuckBanner")}</span><small>${esc(first.task || "")}</small>
    <button class="ghost small" id="stuckHelp">${t("stuckHelp")}</button>
    <button class="ghost small" id="stuckResolve" title="${t("stuckResolveT")}">✓</button>`;
  bar.classList.remove("hidden");
  $("#stuckHelp").onclick = () => openHelpForStuck(first);
  $("#stuckResolve").onclick = resolveStuck;
}
function openStuckDialog() {
  openDialogSel("#stuckDialog");
  $("#stuckNote").value = "";
  $("#stuckTask").innerHTML = tasks.filter((x) => x.status !== "done").map((x) =>
    `<option value="${x.id}">${esc(x.title)}</option>`).join("");
}
async function sendStuckSignal() {
  const taskId = $("#stuckTask").value;
  const task = tasks.find((x) => x.id === taskId);
  const note = $("#stuckNote").value.trim().slice(0, 200);
  if (!task) { toast(t("stuckNeedTask")); return; }
  try {
    const items = [...stuckSignals, { task: task.title, task_id: taskId, note, at: now(), resolved: false, hidden_from: myOwner || null }];
    await setDoc(stuckDoc(), { items: items.slice(-20) });
    $("#stuckDialog").close();
    toast(t("stuckSent"));
  } catch (err) { toast(t("saveErr")); }
}
async function resolveStuck() {
  try {
    const items = stuckSignals.map((s, i) => (i === stuckSignals.findIndex((x) => !x.resolved) ? { ...s, resolved: true } : s));
    await setDoc(stuckDoc(), { items });
  } catch (err) { toast(t("saveErr")); }
}
function openHelpForStuck(signal) {
  // Kaki drafts a group message offering help, without naming anyone
  const text = lang === "bm"
    ? `Eh korang, someone stuck on "${signal.task}" — ada sesiapa boleh tolong tengok sekali? 🙏 ${location.href}`
    : `Eh guys, someone's stuck on "${signal.task}" — can someone pair up and help? 🙏 ${location.href}`;
  window.open("https://wa.me/?text=" + encodeURIComponent(text), "_blank");
}

// ---------- Similarity pre-check between members' parts ----------
// Shingle-based Jaccard similarity, fully client-side. 5-word shingles catch copied sentences
// while ignoring normal technical vocabulary that every part must use.
function shingles(text, n = 5) {
  const words = text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
  const out = new Set();
  for (let i = 0; i + n <= words.length; i++) out.add(words.slice(i, i + n).join(" "));
  return out;
}
function similarity(a, b) {
  const A = shingles(a), B = shingles(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const s of A) if (B.has(s)) inter++;
  return inter / (A.size + B.size - inter);
}
function runSimilarityCheck() {
  const chosen = reportParts.filter((p) => p.include);
  if (chosen.length < 2) { $("#simStatus").textContent = t("simNeedTwo"); return; }
  $("#simStatus").textContent = t("simRunning");
  const pairs = [];
  for (let i = 0; i < chosen.length; i++) for (let j = i + 1; j < chosen.length; j++) {
    pairs.push({ a: chosen[i], b: chosen[j], score: similarity(chosen[i].text, chosen[j].text) });
  }
  pairs.sort((x, y) => y.score - x.score);
  const rows = pairs.map((p) => {
    const pct = Math.round(p.score * 100);
    const cls = p.score >= 0.25 ? "bad" : p.score >= 0.12 ? "mid" : "ok";
    return `<div class="simRow ${cls}">
      <span class="simPair">${esc(p.a.title)} ↔ ${esc(p.b.title)}</span>
      <b>${pct}%</b>
      ${cls !== "ok" ? `<small>${t("simHigh")}</small>` : ""}
    </div>`;
  }).join("");
  $("#simStatus").textContent = "";
  $("#simResult").innerHTML = `<p class="hint">${t("simExplain")}</p>` + rows;
  if (pairs.some((p) => p.score >= 0.25)) toast(t("simWarn"));
}

// ---------- AI rubric check for the final report ----------
async function onRubricFilePicked(file) {
  if (!file) return;
  $("#rubricDropTitle").textContent = t("readingFile") + " " + file.name + "…";
  try {
    const text = (await readFile(file)).replace(/\s+\n/g, "\n").trim();
    if (text.length < 40) throw new Error(t("aiNoText"));
    $("#rubricDrop").classList.add("has");
    $("#rubricDropTitle").textContent = file.name;
    $("#rubricDropSub").textContent = `${text.split(/\s+/).length} ${t("aiWords")}`;
    $("#rubricText").value = text;
  } catch (err) {
    $("#rubricDrop").classList.remove("has");
    $("#rubricDropTitle").textContent = t("rubricDropTitle");
    $("#rubricDropSub").textContent = err.message;
  }
}
function reportTextForRubric() {
  const chosen = reportParts.filter((p) => p.include);
  return chosen.map((p) => `${p.title}\n${p.text}`).join("\n\n");
}
async function runRubricCheck() {
  const rubric = ($("#rubricText").value || "").trim();
  const report = reportTextForRubric();
  if (!rubric) { $("#rubricStatus").textContent = t("rubricNeed"); return; }
  if (!report) { $("#rubricStatus").textContent = t("rubricNeedReport"); return; }
  $("#rubricGo").disabled = true;
  $("#rubricStatus").textContent = t("rubricMarking");
  $("#rubricResult").innerHTML = "";
  try {
    const r = await fetch("/api/breakdown", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "rubric", board: { name: groupName, subject: groupMeta.subject || "" }, rubric: rubric.slice(0, 12000), report: report.slice(0, 30000), lang }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || t("aiError"));
    $("#rubricStatus").textContent = "";
    renderRubricResult(j);
    // Remember the rubric on the group for next time
    try { await updateDoc(doc(fdb, "groups", groupId), { rubric_text: rubric.slice(0, 12000) }); } catch {}
    toast(t("rubricDone"));
  } catch (err) { $("#rubricStatus").textContent = err.message; }
  finally { $("#rubricGo").disabled = false; }
}
function renderRubricResult(j) {
  const row = (c) => `<div class="ruRow">
      <div class="ruHead"><b>${esc(c.mark)}</b><span>${esc(c.name)}</span></div>
      ${c.evidence ? `<blockquote class="ruEv">${esc(c.evidence)}</blockquote>` : ""}
      ${c.advice ? `<p class="ruAdvice">${esc(c.advice)}</p>` : ""}
    </div>`;
  $("#rubricResult").innerHTML = (j.criteria || []).map(row).join("") + (j.total ? `<div class="ruTotal">${esc(j.total)}</div>` : "");
}
// ---------- Recent activity feed ----------
// verbs: created, moved, done, reopened, assigned, checked, deleted
function logActivity(verb, taskTitle, extra) {
  if (!groupId) return;
  const actor = myOwner ? members.find((m) => m.id === myOwner)?.name : null;
  const row = { who: actor || t("someone"), what: verb, task: taskTitle || "", at: now(), ...(extra || {}) };
  addDoc(col(groupId, "activity"), row).catch(() => {}); // log must never break the main action
}
let activity = [];
function renderActivity() {
  const wrap = $("#activityList");
  if (!wrap) return;
  $(".acCount").textContent = activity.length ? String(activity.length) : "";
  wrap.innerHTML = activity.slice(0, 15).map((a) => `<div class="acRow">
      <span class="acWho">${esc(a.who)}</span>
      <span class="acWhat">${esc(t("act_" + a.what, a))}</span>
      <span class="acWhen" title="${esc(a.at)}">${esc(relWhen(new Date(a.at)))}</span>
    </div>`).join("") || `<div class="empty">${t("actEmpty")}</div>`;
}
// ---------- AI checklist per task ----------
let clTaskId = null;
function renderChecklist(items) {
  $("#checklistBody").innerHTML = (items || []).map((c, i) => `<label class="clRow">
      <input type="checkbox" data-cl-i="${i}" ${c.done ? "checked" : ""} />
      <span class="${c.done ? "done" : ""}">${esc(c.text)}</span>
    </label>`).join("") || `<div class="empty">${t("checklistNone")}</div>`;
}
async function addChecklistItem() {
  const task = tasks.find((x) => x.id === clTaskId);
  const text = $("#clAddText").value.trim();
  if (!task || !text) return;
  const items = [...(task.checklist || []), { text: text.slice(0, 200), done: false }];
  try {
    await updateDoc(doc(col(groupId, "tasks"), clTaskId), { checklist: items, updated_at: serverTimestamp(), updated_by: myOwner || null });
    task.checklist = items;
    $("#clAddText").value = "";
    renderChecklist(items);
  } catch (err) { toast(t("saveErr")); }
}
async function openChecklist(taskId, regen) {
  const task = tasks.find((x) => x.id === taskId);
  if (!task) return;
  clTaskId = taskId;
  $("#checklistTitle").textContent = task.title;
  $("#checklistStatus").textContent = "";
  if (!task.checklist?.length || regen) {
    $("#checklistBody").innerHTML = `<div class="empty">${t("checklistAsking")}</div>`;
    openDialogSel("#checklistDialog");
    $("#checklistRedo").disabled = true;
    try {
      const r = await fetch("/api/breakdown", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "subtasks", task: { title: task.title, deadline: task.deadline || null }, brief: groupMeta.brief_text || "", lang }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || t("aiError"));
      const items = j.steps.map((text) => ({ text, done: false }));
      // Save even if the dialog was closed while the AI was thinking —
      // the result is never lost, and the toast confirms it landed.
      await updateDoc(doc(col(groupId, "tasks"), taskId), { checklist: items, updated_at: serverTimestamp(), updated_by: myOwner || null });
      task.checklist = items;
      toast(t("checklistReady"));
    } catch (err) {
      // surface errors both in the dialog (if open) and as a toast (if closed)
      $("#checklistStatus").textContent = err.message;
      if (!$("#checklistDialog").open) toast(err.message);
      return;
    } finally { $("#checklistRedo").disabled = false; }
  } else openDialogSel("#checklistDialog");
  if ($("#checklistDialog").open) renderChecklist(task.checklist);
}
async function toggleChecklistItem(i, checked) {
  const task = tasks.find((x) => x.id === clTaskId);
  if (!task?.checklist?.[i]) return;
  task.checklist[i].done = checked;
  try {
    await updateDoc(doc(col(groupId, "tasks"), clTaskId), { checklist: task.checklist, updated_at: serverTimestamp(), updated_by: myOwner || null });
    if (checked && task.checklist.every((c) => c.done)) {
      toast(t("checklistAllDone"));
      if (clTaskId) {
        const btn = document.querySelector(`button[data-cl="${clTaskId}"]`) || document.querySelector(`article.task[data-id="${clTaskId}"]`);
        confetti(20, btn || undefined);
      }
    }
  } catch (err) { toast(t("saveErr")); task.checklist[i].done = !checked; renderChecklist(task.checklist); }
}
// ---------- Meeting finder ----------
const MEET_SLOTS = ["morning", "afternoon", "evening"]; // stored keys
let meetMine = {};   // "YYYY-MM-DD|slot" -> true
let meetAll = {};    // memberId -> same shape
const meetSlotLbl = (s) => t("slot_" + s);
function meetDays() {
  const out = [];
  const d = today();
  for (let i = 0; i < 7; i++) {
    const x = new Date(d); x.setDate(x.getDate() + i);
    out.push([x.getFullYear(), String(x.getMonth() + 1).padStart(2, "0"), String(x.getDate()).padStart(2, "0")].join("-"));
  }
  return out;
}
const fmtDay = (iso) => new Date(iso + "T00:00:00").toLocaleDateString(lang === "bm" ? "ms-MY" : "en-MY", { weekday: "short", day: "numeric", month: "short" });
function renderMeetGrid() {
  const days = meetDays();
  $("#meetGrid").innerHTML = `<div class="mgRow mgHead"><span></span>${MEET_SLOTS.map((s) => `<span>${meetSlotLbl(s)}</span>`).join("")}</div>` +
    days.map((d) => `<div class="mgRow">
      <span class="mgDay">${esc(fmtDay(d))}</span>
      ${MEET_SLOTS.map((s) => `<button type="button" class="mgCell ${meetMine[d + "|" + s] ? "on" : ""}" data-mg="${d}|${s}" aria-pressed="${!!meetMine[d + "|" + s]}"></button>`).join("")}
    </div>`).join("");
}
function renderMeetBest() {
  const days = meetDays();
  const counts = {}; // slot -> {n: available members, names: [...]}
  for (const d of days) for (const s of MEET_SLOTS) {
    const key = d + "|" + s;
    const free = members.filter((m) => m.id === myOwner ? meetMine[key] : meetAll[m.id]?.[key]);
    counts[key] = { key, date: d, slot: s, n: free.length, names: free.map((m) => m.name) };
  }
  const ranked = Object.values(counts).sort((a, b) => b.n - a.n || a.date.localeCompare(b.date)).filter((x) => x.n > 0).slice(0, 3);
  const saved = Object.keys(meetAll).length + (myOwner && !Object.keys(meetAll).includes(myOwner) ? 1 : 0);
  $("#meetWho").textContent = `${t("meetYou")} ${myOwner ? members.find((m) => m.id === myOwner)?.name || "—" : "—"} · ${t("metSaved")}: ${saved}/${members.length}`;
  if (!ranked.length || ranked[0].n === 0) { $("#meetBest").innerHTML = `<div class="empty">${t("meetNoOverlap")}</div>`; $("#meetWA").classList.add("hidden"); return; }
  $("#meetBest").innerHTML = ranked.map((r, i) => `<div class="mbRow ${i === 0 ? "top" : ""}">
      <b>${esc(fmtDay(r.date))} · ${meetSlotLbl(r.slot)}</b>
      <span>${r.n}/${members.length} ${t("meetFree")}${i === 0 ? " ✓" : ""}</span>
      <small>${esc(r.names.join(", "))}</small>
    </div>`).join("");
  $("#meetWA").classList.toggle("hidden", ranked[0].n < 1);
  window.__meetTop = ranked[0];
}
let meetAfterPick = false;
async function openMeet() {
  if (!myOwner) {
    toast(t("meetPickName"));
    meetAfterPick = true;
    pickMe(); // creates pickDialog on first use
    if (!pickDialog._meetHook) {
      pickDialog._meetHook = true;
      pickDialog.addEventListener("close", () => { if (meetAfterPick && myOwner) { meetAfterPick = false; openMeet(); } else meetAfterPick = false; });
    }
    return;
  }
  meetMine = {};
  try {
    const snap = await getDocs(collection(fdb, "groups", groupId, "availability"));
    meetAll = {};
    snap.forEach((d) => { meetAll[d.id] = d.data().slots || {}; });
    if (meetAll[myOwner]) meetMine = { ...meetAll[myOwner] };
  } catch { meetAll = {}; }
  renderMeetGrid(); renderMeetBest();
  openDialogSel("#meetDialog");
}
async function saveMeet() {
  if (!myOwner) { toast(t("meetPickName")); return; }
  try {
    await setDoc(doc(fdb, "groups", groupId, "availability", myOwner), { slots: meetMine, updated_at: now() });
    meetAll[myOwner] = meetMine;
    toast(t("meetSaved"));
    renderMeetBest();
  } catch (err) { toast(t("saveErr")); }
}
function proposeMeet() {
  const top = window.__meetTop;
  if (!top) return;
  const when = `${fmtDay(top.date)} ${meetSlotLbl(top.slot)}`;
  const cal = meetCalendarLink();
  const lines = [
    lang === "bm" ? `Eh korang, meeting untuk ${groupName}? 👋` : `Eh guys, meeting for ${groupName}? 👋`,
    `${t("meetProposeL1")}: ${when}`,
    top.n < members.length ? `(${members.length - top.n} ${t("meetProposeMiss")})` : "",
    cal ? `${t("meetAddCal")}: ${cal}` : "",
    `OK? ${location.origin + location.pathname}?g=${groupId}`,
  ];
  window.open("https://wa.me/?text=" + encodeURIComponent(lines.filter(Boolean).join("\n")), "_blank");
}
function meetCalendarLink() {
  const top = window.__meetTop;
  if (!top) return "";
  // 2h meeting on that day; morning 10:00, afternoon 14:00, evening 20:00 local
  const hour = top.slot === "morning" ? 10 : top.slot === "afternoon" ? 14 : 20;
  const [y, mo, d] = top.date.split("-").map(Number);
  const pad = (n) => String(n).padStart(2, "0");
  const start = `${y}${pad(mo)}${pad(d)}T${pad(hour)}0000`;
  const end = `${y}${pad(mo)}${pad(d)}T${pad(hour + 2)}0000`;
  const params = new URLSearchParams({ action: "TEMPLATE", text: groupName, dates: start + "/" + end, details: location.href });
  return "https://calendar.google.com/calendar/render?" + params.toString();
}
$("#meetGrid").addEventListener("click", (e) => {
  const cell = e.target.closest("[data-mg]"); if (!cell) return;
  const key = cell.dataset.mg;
  if (meetMine[key]) delete meetMine[key]; else meetMine[key] = true;
  cell.classList.toggle("on");
  cell.setAttribute("aria-pressed", String(!!meetMine[key]));
});
// ---------- .ics calendar export ----------
// RFC 5545: escape text, fold is not required for our short lines.
const icsEsc = (s) => String(s || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const icsStamp = (d) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, ""); // UTC basic format
const icsDay = (isoDate) => {
  // all-day event: DTSTART;VALUE=DATE=YYYYMMDD, one-day duration (next day as exclusive end)
  const d = new Date(isoDate + "T00:00:00");
  const pad = (n) => String(n).padStart(2, "0");
  const next = new Date(d); next.setDate(next.getDate() + 1);
  return `DTSTART;VALUE=DATE:${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}\nDTEND;VALUE=DATE:${next.getFullYear()}${pad(next.getMonth() + 1)}${pad(next.getDate())}`;
};
function exportIcs() {
  const evs = [];
  let seq = 0;
  const uid = (s) => `${s}-${groupId}@groupkaki`;
  for (const task of tasks) {
    if (!task.deadline) continue;
    const owner = members.find((m) => m.id === task.owner_id)?.name;
    evs.push(`BEGIN:VEVENT\nUID:${uid(task.id)}\nDTSTAMP:${icsStamp(new Date())}\n${icsDay(task.deadline)}\nSUMMARY:${icsEsc(`${owner ? owner + ": " : ""}${task.title}`)}\nDESCRIPTION:${icsEsc(groupName)}\nEND:VEVENT`);
    seq++;
  }
  if (groupMeta.due) evs.push(`BEGIN:VEVENT\nUID:${uid("due")}\nDTSTAMP:${icsStamp(new Date())}\n${icsDay(groupMeta.due)}\nSUMMARY:${icsEsc((lang === "bm" ? "HANTAR: " : "SUBMIT: ") + groupName)}\nDESCRIPTION:${icsEsc(groupName)}\nEND:VEVENT`);
  if (!evs.length) { toast(t("icsNone")); return; }
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//GroupKaki//EN", "CALSCALE:GREGORIAN", ...evs, "END:VCALENDAR"].join("\r\n") + "\r\n";
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([ics], { type: "text/calendar" }));
  a.download = groupName.replace(/[\\/:*?"<>|]/g, "_") + "-deadlines.ics";
  a.click();
  URL.revokeObjectURL(a.href);
  toast(`${t("icsDone")}${evs.length}`);
}
// ---------- Accessibility: focus management & keyboard nav ----------
// Remember the element that opened a dialog; restore focus when it closes.
let lastFocus = null;
function openDialogSel(sel) {
  const dlg = $(sel);
  if (!dlg) return;
  lastFocus = document.activeElement;
  dlg.showModal();
  dlg.addEventListener("close", () => { if (lastFocus?.isConnected) { try { lastFocus.focus(); } catch {} } }, { once: true });
}
// Task cards: Enter opens the ••• menu (the only keyboard-reachable per-card action cluster),
// arrow keys move between cards.
document.addEventListener("keydown", (e) => {
  // the target can be document/window (e.g. Ctrl+K right after a button click), not just Elements
  if (!(e.target instanceof Element) || e.target.matches("input,textarea,select,[contenteditable]")) return;
  const card = e.target.closest?.("article.task");
  if (card) {
    if (e.key === "Enter" || e.key === " ") {
      const menu = card.querySelector("details.more");
      if (menu) { e.preventDefault(); menu.open = true; menu.querySelector("button")?.focus(); }
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const all = [...document.querySelectorAll("article.task")];
      const i = all.indexOf(card);
      const next = all[i + (e.key === "ArrowDown" ? 1 : -1)];
      next?.focus();
    }
  }
});

// ---------- Mobile column tabs ----------
function showColTab(st) {
  document.querySelectorAll("#colTabs .tab").forEach((tb) => {
    const on = tb.dataset.tab === st;
    tb.classList.toggle("on", on);
    tb.setAttribute("aria-selected", String(on));
  });
  document.querySelectorAll(".col").forEach((c) => c.classList.toggle("tabHidden", c.dataset.status !== st));
}
$("#colTabs").addEventListener("click", (e) => {
  const tab = e.target.closest(".tab"); if (!tab) return;
  showColTab(tab.dataset.tab);
});

// ---------- Smart reminders (browser notifications, no server) ----------
let notifTimer = null;
const notifKey = () => "gk_notif_on";
const remindKey = () => "gk_remind_" + groupId;
const remindersFor = () => { try { return JSON.parse(lsGet(remindKey())) || {}; } catch { return {}; } };
const saveReminders = (m) => lsSet(remindKey(), JSON.stringify(m));
function notifOn() { return lsGet(notifKey()) === "1" && typeof Notification !== "undefined" && Notification.permission === "granted"; }
function updateNotifBtn() {
  const btn = $("#notifBtn");
  if (btn) btn.textContent = notifOn() ? t("notifOnLbl") : t("notifToggle");
}
function fireNotif(title, body) {
  if (!notifOn()) return;
  try { new Notification(title, { body, icon: "icon-192.png", tag: "gk-" + title + body.slice(0, 20) }); } catch {}
}
async function toggleNotifs() {
  $("#moreMenu").removeAttribute("open");
  if (typeof Notification === "undefined") { toast(t("notifUnsupported")); return; }
  if (notifOn()) { lsSet(notifKey(), "0"); toast(t("notifOff")); updateNotifBtn(); return; }
  let perm = Notification.permission;
  if (perm !== "granted") perm = await Notification.requestPermission();
  lsSet(notifKey(), perm === "granted" ? "1" : "0");
  toast(perm === "granted" ? t("notifGranted") : t("notifDenied"));
  updateNotifBtn();
  checkReminders(true);
}
// Dedupe: remember what we already notified today, keyed per reason+task
const notifiedSet = () => { try { return JSON.parse(sessionStorage.getItem("gk_notified")) || {}; } catch { return {}; } };
const markNotified = (k) => { const s = notifiedSet(); s[k] = 1; try { sessionStorage.setItem("gk_notified", JSON.stringify(s)); } catch {} };
function checkReminders(force) {
  if (!groupId || !boardLoaded || !notifOn()) return;
  const dayKey = now().slice(0, 10);
  const seen = notifiedSet();
  for (const task of tasks) {
    if (task.status === "done") continue;
    if (task.deadline) {
      const d = daysUntil(task.deadline);
      if (d === 1 && !seen[`soon|${task.id}|${dayKey}`]) {
        markNotified(`soon|${task.id}|${dayKey}`);
        fireNotif(t("notifDueSoonT"), `"${task.title}" ${t("notifDueSoonB")}`);
      } else if (d < 0 && !seen[`late|${task.id}|${dayKey}`]) {
        markNotified(`late|${task.id}|${dayKey}`);
        fireNotif(t("notifOverdueT"), `"${task.title}" ${t("notifOverdueB")}`);
      }
    }
  }
  // per-task "Remind me" times
  const rems = remindersFor();
  const due = Object.entries(rems).filter(([, at]) => at && new Date(at) <= new Date());
  for (const [taskId, at] of due) {
    if (seen[`me|${taskId}|${at}`]) continue;
    markNotified(`me|${taskId}|${at}`);
    const task = tasks.find((x) => x.id === taskId);
    fireNotif(t("notifRemindT"), task ? `"${task.title}"` : t("notifRemindB"));
    delete rems[taskId]; saveReminders(rems);
  }
}
let remindTaskId = null;
const toLocalInput = (d) => {
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
function setTaskReminder(taskId) {
  const task = tasks.find((x) => x.id === taskId);
  if (!task) return;
  remindTaskId = taskId;
  $("#remindTask").textContent = `"${task.title}"`;
  $("#remindStatus").textContent = "";
  $("#remindWhen").value = toLocalInput(new Date(Date.now() + 3600000)); // default: 1 hour from now
  openDialogSel("#remindDialog");
}
function remindQuickPick(kind) {
  const d = new Date();
  if (kind === "1h") d.setHours(d.getHours() + 1);
  else if (kind === "tonight") { d.setHours(21, 0, 0, 0); if (d <= new Date()) d.setDate(d.getDate() + 1); }
  else if (kind === "tomorrow") { d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); }
  $("#remindWhen").value = toLocalInput(d);
}
async function remindConfirm() {
  const at = new Date($("#remindWhen").value);
  if (isNaN(at) || at <= new Date()) { $("#remindStatus").textContent = t("remindBadTime"); return; }
  const rems = remindersFor();
  rems[remindTaskId] = at.toISOString();
  saveReminders(rems);
  $("#remindDialog").close();
  toast(t("remindSet"));
  checkReminders(true);
}
document.querySelectorAll("[data-rpick]").forEach((b) => { b.onclick = () => remindQuickPick(b.dataset.rpick); });
// Someone moved MY task: fire once per activity row (uses the newest activity entries)
let lastActivitySeen = "";
function watchMyTasksMoved() {
  if (!notifOn() || !myOwner || !activity.length) return;
  const newest = activity[0];
  if (!newest || newest.at === lastActivitySeen) return;
  lastActivitySeen = newest.at;
  const affected = tasks.filter((x) => x.updated_by && x.updated_by !== myOwner && x.owner_id === myOwner && x.status === "doing");
  if (affected.length && newest.what === "moved") {
    fireNotif(t("notifMovedT"), `"${newest.task}" ${t("notifMovedB")}`);
  }
}

// ---------- Guide & setup checklist ----------
let gIdx = 0;
function showSlide(i) {
  const slides = document.querySelectorAll(".gSlide");
  gIdx = Math.max(0, Math.min(i, slides.length - 1));
  slides.forEach((s, n) => s.classList.toggle("on", n === gIdx));
  document.querySelectorAll(".gPips i").forEach((p, n) => p.classList.toggle("on", n === gIdx));
  $("#gNext").textContent = gIdx === slides.length - 1 ? t("gotIt") : t("next");
}
function openGuide() { showSlide(0); openDialogSel("#guide"); }
function closeGuide() { $("#guide").close(); lsSet("gk_guide_seen", "1"); }
$("#guideBtn").onclick = openGuide;
// user menu: close after any button click, and on outside clicks (site-wide)
$("#userMenu").addEventListener("click", (e) => { if (e.target.closest("button")) $("#userMenu").removeAttribute("open"); });
document.addEventListener("click", (e) => { const um = $("#userMenu"); if (um?.open && !um.contains(e.target)) um.removeAttribute("open"); });
$("#gSkip").onclick = closeGuide;
$("#gNext").onclick = () => (gIdx === document.querySelectorAll(".gSlide").length - 1 ? closeGuide() : showSlide(gIdx + 1));
$("#gTour").onclick = () => { closeGuide(); startTour(true); };
$("#guide").addEventListener("close", () => lsSet("gk_guide_seen", "1"));

const setupKey = () => "gk_setup_" + groupId;
function updateSetup() {
  if (!groupId || lsGet(setupKey()) !== "show") return $("#setupList").classList.add("hidden");
  const s = { tasks: tasks.length > 0, share: lsGet(setupKey() + "_shared") === "1", start: tasks.some((x) => x.status !== "todo") };
  document.querySelectorAll("#setupList li").forEach((li) => li.classList.toggle("done", !!s[li.dataset.step]));
  if (s.tasks && s.share && s.start) { lsSet(setupKey(), "done"); toast(t("boardSetupDone")); }
  $("#setupList").classList.toggle("hidden", lsGet(setupKey()) !== "show");
}
async function copyInvite() {
  try { await navigator.clipboard.writeText(location.href); } catch { prompt(t("copyThisLink"), location.href); }
  lsSet(setupKey() + "_shared", "1");
  toast(t("inviteCopied"));
  updateSetup();
}

// ---------- My tasks (filter the board to one member) ----------
const meKey = () => "gk_me_" + groupId;
function updateMyTasksBtn() {
  const m = members.find((x) => x.id === myOwner);
  $("#myTasksBtn").textContent = m ? t("showing") + m.name : t("myTasks");
  $("#myTasksBtn").classList.toggle("on", !!m);
}
function applyMyOwner(id) {
  myOwner = id;
  lsSet(meKey(), id || "");
  updateMyTasksBtn();
  render();
}
let pickDialog = null;
function pickMe() {
  if (!pickDialog) {
    pickDialog = document.createElement("dialog");
    pickDialog.addEventListener("close", () => {
      const id = pickDialog.returnValue;
      if (id && id !== "cancel") applyMyOwner(id);
    });
    document.body.appendChild(pickDialog);
  }
  pickDialog.innerHTML = `<form method="dialog">
    <h2>${t("whichYou")}</h2>
    <p class="hint">${t("pickHint")}</p>
    <div class="pickList">${members.map((m) => `<button value="${m.id}" class="small ghost" ${m.id === myOwner ? "autofocus" : ""}>${esc(m.name)}</button>`).join("")}</div>
    <menu><button value="cancel" class="ghost small">${t("cancel")}</button></menu>
  </form>`;
  lastFocus = document.activeElement;
  if (!pickDialog._focusHook) {
    pickDialog._focusHook = true;
    pickDialog.addEventListener("close", () => { if (lastFocus?.isConnected) { try { lastFocus.focus(); } catch {} } });
  }
  pickDialog.showModal();
}
function toggleMyTasks() { myOwner ? applyMyOwner(null) : pickMe(); }

// ---------- WhatsApp daily digest ----------
function buildDigest() {
  const notDone = tasks.filter((x) => x.status !== "done");
  const overdue = notDone.filter((x) => x.deadline && daysUntil(x.deadline) < 0);
  const dueToday = notDone.filter((x) => x.deadline && daysUntil(x.deadline) === 0);
  const dueSoon = notDone.filter((x) => x.deadline && daysUntil(x.deadline) === 1);
  const doing = notDone.filter((x) => x.status === "doing");
  const doneN = tasks.length - notDone.length;
  const pct = tasks.length ? Math.round((doneN / tasks.length) * 100) : 0;
  const lines = [`${t("digestGreet")} ${groupName} 👋`];
  if (overdue.length) lines.push(`⚠️ ${t("digestOverdue")}: ${overdue.map(taskWho).join(", ")}`);
  if (dueToday.length) lines.push(`🔥 ${t("digestDueToday")}: ${dueToday.map(taskWho).join(", ")}`);
  if (dueSoon.length) lines.push(`⏰ ${t("digestDueTomorrow")}: ${dueSoon.map(taskWho).join(", ")}`);
  if (doing.length) lines.push(t("digestWorking"), ...doing.map((x) => `• ${remindee(x)} — ${x.title}`));
  lines.push(`${t("digestProgress")}: ${doneN}/${tasks.length} ${t("digestDone")} (${pct}%) — ${t("digestKeep")} 💪`);
  return lines.join("\n");
}
const taskWho = (x) => `"${x.title}" (${remindee(x)})`;
const remindee = (x) => members.find((m) => m.id === x.owner_id)?.name || (lang === "bm" ? "sesiapa" : "anyone");
function openDigest() {
  $("#digestBody").textContent = buildDigest();
  openDialogSel("#digestDialog");
}
async function copyDigest() {
  const text = buildDigest();
  try { await navigator.clipboard.writeText(text); toast(t("digestCopied")); }
  catch { prompt(t("copyThisLink"), text); }
}
function waDigest() { window.open("https://wa.me/?text=" + encodeURIComponent(buildDigest()), "_blank"); }

// ---------- Ask Kaki (AI assistant) ----------
let kakiHistory = [];
function boardJSON() {
  const notDone = tasks.filter((x) => x.status !== "done");
  return {
    board: { name: groupName, subject: groupMeta.subject || "", due_date: groupMeta.due || null, today: now().slice(0, 10) },
    members: members.map((m) => m.name),
    tasks: tasks.map((x) => ({
      title: x.title,
      owner: members.find((m) => m.id === x.owner_id)?.name || null,
      status: x.status,
      deadline: x.deadline || null,
    })),
    progress: notDone.length || tasks.length ? `${tasks.length - notDone.length}/${tasks.length} done` : "no tasks",
  };
}
// Safe minimal markdown for Kaki answers: escape first, then **bold**, *italic*, "- " bullets, line breaks.
function kakiMd(text) {
  const lines = esc(text).split("\n");
  let out = "", inList = false;
  const fmt = (s) => s
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/(?<![\w*])\*([^*\s][^*]*)\*(?![\w*])/g, "<i>$1</i>");
  for (const line of lines) {
    const li = line.match(/^[\-•]\s+(.*)$/);
    if (li) {
      if (!inList) { out += "<ul>"; inList = true; }
      out += `<li>${fmt(li[1])}</li>`;
    } else {
      if (inList) { out += "</ul>"; inList = false; }
      if (line.trim()) out += `<p>${fmt(line)}</p>`;
    }
  }
  if (inList) out += "</ul>";
  return out || "<p></p>";
}

function kakiBubble(text, who) {
  const el = document.createElement("div");
  el.className = "kakiMsg " + who;
  el.textContent = text;
  $("#kakiLog").appendChild(el);
  $("#kakiLog").scrollTop = $("#kakiLog").scrollHeight;
}
function toggleKaki(open) {
  const box = $("#kakiChat");
  const show = open ?? box.classList.contains("hidden");
  box.classList.toggle("hidden", !show);
  $("#kakiBtn").classList.toggle("off", show);
  if (show && !kakiHistory.length) kakiBubble(t("kakiHello"), "kaki");
  if (show) $("#kakiForm").q.focus();
  else $("#kakiBtn").focus();
}
// Esc closes the chat panel (it's a panel, not a dialog, so wire it manually)
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !$("#kakiChat").classList.contains("hidden") && !document.querySelector("dialog[open]")) toggleKaki(false);
});
async function askKaki(q) {
  kakiBubble(q, "me");
  kakiHistory.push({ role: "user", content: q });
  const thinking = document.createElement("div");
  thinking.className = "kakiMsg kaki kakiThinking";
  thinking.textContent = "…";
  $("#kakiLog").appendChild(thinking);
  $("#kakiLog").scrollTop = $("#kakiLog").scrollHeight;
  try {
    const r = await fetch("/api/breakdown", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "ask", question: q, board: boardJSON(), history: kakiHistory.slice(0, -1), lang }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || t("kakiErr"));
    const answer = j.answer || t("kakiErr");
    thinking.classList.remove("kakiThinking");
    thinking.innerHTML = kakiMd(answer);
    kakiHistory.push({ role: "assistant", content: answer });
  } catch (err) {
    thinking.textContent = err.message || t("kakiErr");
  }
  $("#kakiLog").scrollTop = $("#kakiLog").scrollHeight;
}

// ---------- Contribution summary (peer evaluation) ----------
function contribRows() {
  return members.map((m) => {
    const mine = tasks.filter((x) => x.owner_id === m.id);
    const done = mine.filter((x) => x.status === "done");
    return { m, mine, done, pct: mine.length ? Math.round((done.length / mine.length) * 100) : 0, timeMs: memberTime(m.id) };
  });
}
const fmtHours = (ms) => {
  const h = Math.floor(ms / 3600000), min = Math.round((ms % 3600000) / 60000);
  return h ? `${h}h ${min}m` : `${min}m`;
};
function contribText(rows) {
  const lines = [`${t("contribTitle")} — ${groupName}`, ""];
  for (const { m, mine, done, pct, timeMs } of rows) {
    lines.push(`${m.name}: ${done.length}/${mine.length} ${t("tasksDone")} (${pct}%)${timeMs ? ` · ${t("timeTotalLbl")} ${fmtHours(timeMs)}` : ""}`);
    done.forEach((x) => lines.push(`  - ${x.title}${x.time_ms ? ` (${fmtHours(x.time_ms)})` : ""}`));
    lines.push("");
  }
  return lines.join("\n").trim();
}
function openContrib() {
  const rows = contribRows();
  $("#contribSummary").innerHTML = rows.map(({ m, mine, done, pct, timeMs }) => `<div class="csRow">
      <div class="csHead">${avatar(m)}<b>${esc(m.name)}</b><span class="bc">${done.length}/${mine.length} · ${pct}%${timeMs ? ` · ⏱ ${fmtHours(timeMs)}` : ""}</span></div>
      ${done.length ? `<ul>${done.map((x) => `<li>${esc(x.title)}${x.time_ms ? ` <small>(${fmtHours(x.time_ms)})</small>` : ""}</li>`).join("")}</ul>` : `<p class="csNone">${t("noFinished")}</p>`}
    </div>`).join("") || `<div class="empty">${t("noMembers")}</div>`;
  openDialogSel("#contribDialog");
}
async function copyContrib() {
  const text = contribText(contribRows());
  try { await navigator.clipboard.writeText(text); toast(t("myTasksCopied")); }
  catch { prompt(t("copyThisLink"), text); }
  $("#contribDialog").close();
}

// ---------- Edit board (details + members) ----------
function openEditBoard() {
  const f = $("#editBoardForm");
  f.name.value = groupName;
  f.subject.value = groupMeta.subject || "";
  f.due_date.value = groupMeta.due || "";
  $("#reviewToggle").checked = !!groupMeta.has_review;
  const au = groupMeta.automations || {};
  $("#auNotifyDep").checked = !!au.notifyDep;
  $("#auFlagOverdue").checked = !!au.flagOverdue;
  $("#auMsCelebrate").checked = !!au.msCelebrate;
  f.members.value = members.map((m) => m.name).join("\n");
  $("#editBoardStatus").textContent = "";
  openDialogSel("#editBoardDialog");
}

async function saveBoardEdits() {
  const f = $("#editBoardForm");
  const name = f.name.value.trim();
  const names = f.members.value.split("\n").map((n) => n.trim()).filter(Boolean);
  if (!name || !names.length) { $("#editBoardStatus").textContent = t("needName"); return; }
  const kept = {};
  for (const m of members) {
    const match = names.find((n) => n.toLowerCase() === m.name.toLowerCase());
    if (match !== undefined) kept[m.id] = match;
  }
  const removed = members.filter((m) => !(m.id in kept));
  const orphans = tasks.filter((x) => x.owner_id && x.status !== "done" && removed.some((m) => m.id === x.owner_id));
  let useAI = false;
  if (removed.length) {
    const who = removed.length === 1 ? removed[0].name : removed.length + " " + t("taskS");
    if (orphans.length) useAI = confirm(`${who} — ${t("removedAskAI")}\n\n${orphans.length} ${t("unfinished")}\n\n${t("okAISplit")}\n${t("cancelUnassign")}`);
    else if (!confirm(`${who} — ${t("removedAskAI")}`)) return;
  }
  $("#editBoardSave").disabled = true;
  $("#editBoardStatus").textContent = t("saving");
  try {
    const keptNames = new Set(Object.values(kept).map((n) => n.toLowerCase()));
    const added = names.filter((n) => !keptNames.has(n.toLowerCase()) && !removed.some((m) => m.name.toLowerCase() === n.toLowerCase()));
    const b = writeBatch(fdb);
    b.update(doc(fdb, "groups", groupId), { name, subject: f.subject.value.trim(), due_date: f.due_date.value || null, has_review: $("#reviewToggle").checked,
      automations: { notifyDep: $("#auNotifyDep").checked, flagOverdue: $("#auFlagOverdue").checked, msCelebrate: $("#auMsCelebrate").checked } });
    for (const [id, newName] of Object.entries(kept)) b.update(doc(col(groupId, "members"), id), { name: newName });
    removed.forEach((m) => b.delete(doc(col(groupId, "members"), m.id)));
    let order = members.reduce((mx, m) => Math.max(mx, m.order ?? 0), 0);
    added.forEach((n) => b.set(doc(col(groupId, "members")), { name: n, order: ++order }));
    orphans.forEach((t) => b.update(doc(col(groupId, "tasks"), t.id), { owner_id: null }));
    await b.commit();
    $("#editBoardDialog").close();
    toast(t("boardSaved"));
    // apply the review-column change immediately (no live listener on the group doc)
    groupMeta.has_review = $("#reviewToggle").checked;
    groupMeta.automations = { notifyDep: $("#auNotifyDep").checked, flagOverdue: $("#auFlagOverdue").checked, msCelebrate: $("#auMsCelebrate").checked };
    document.querySelectorAll(".colReview, .tabReview").forEach((el) => el.classList.toggle("hidden", !groupMeta.has_review));
    $(".board").classList.toggle("fourCols", groupMeta.has_review);
    if (useAI && orphans.length) await openReSplit(orphans, Object.values(kept), added);
    else location.reload(); // refresh members, avatars and owner lists from Firestore
  } catch (err) { $("#editBoardStatus").textContent = t("boardSaveErr") + err.message; openDialogSel("#editBoardDialog"); }
  finally { $("#editBoardSave").disabled = false; }
}

// ---------- AI re-split when a member leaves ----------
let reSplitTasks = [], reSplitMembers = [];
async function openReSplit(orphans, keptMembers, addedNames) {
  reSplitTasks = orphans.map((x) => ({ ...x, newOwner: null }));
  $("#reSplitStatus").textContent = t("reSplitAsking");
  $("#reSplitSave").classList.add("hidden");
  $("#reSplitPreview").innerHTML = "";
  openDialogSel("#reSplitDialog");
  // The board edits are already committed, so pull the fresh member list (renames + adds included)
  const fresh = await getDocs(query(col(groupId, "members"), orderBy("order"))).catch(() => null);
  reSplitMembers = fresh ? fresh.docs.map((d) => ({ id: d.id, ...d.data() })) : [...keptMembers, ...addedNames.map((n) => ({ id: null, name: n, order: 0 }))];
  const leftIds = orphans.map((x) => x.owner_id);
  const roster = reSplitMembers.map((m) => ({ name: m.name, count: tasks.filter((x) => x.owner_id === m.id && x.status !== "done" && !leftIds.includes(x.owner_id)).length }));
  let ok = false;
  if (roster.length) {
    try {
      const r = await fetch("/api/breakdown", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "reassign", tasks: orphans.map((x) => ({ id: x.id, title: x.title, deadline: x.deadline || null })), members: roster }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "AI failed");
      for (const a of j.assign) {
        const task = reSplitTasks.find((x) => x.id === a.task_id);
        const m = reSplitMembers.find((x) => x.name.toLowerCase() === String(a.owner || "").trim().toLowerCase());
        if (task && m) task.newOwner = m.name;
      }
      if (reSplitTasks.every((x) => x.newOwner)) ok = true;
    } catch { ok = false; }
  }
  if (!ok) {
    // Round-robin fallback: least loaded first, then alternate
    const order = roster.slice().sort((a, b) => a.count - b.count);
    if (order.length) {
      let idx = 0;
      for (const task of reSplitTasks) { if (!task.newOwner) task.newOwner = order[idx++ % order.length].name; }
    }
    $("#reSplitStatus").textContent = t("aiFallback");
  } else $("#reSplitStatus").textContent = t("aiShared");
  renderReSplit();
  $("#reSplitSave").classList.remove("hidden");
}
function renderReSplit() {
  const names = reSplitMembers.map((m) => m.name);
  $("#reSplitPreview").innerHTML = reSplitTasks.map((task, i) => `<div class="aiTask">
      <span class="rsTitle">${esc(task.title)}</span>
      <select data-resplit="${i}" aria-label="${t("changeOwner")}">
        <option value="">${t("unassigned")}</option>
        ${names.map((n) => `<option value="${esc(n)}" ${n === task.newOwner ? "selected" : ""}>${esc(n)}</option>`).join("")}
      </select>
    </div>`).join("");
}
$("#reSplitPreview").addEventListener("change", (e) => {
  const el = e.target.closest("[data-resplit]"); if (!el) return;
  reSplitTasks[+el.dataset.resplit].newOwner = el.value || null;
});
async function saveReSplit() {
  const b = writeBatch(fdb);
  reSplitTasks.forEach((task) => {
    if (!task.newOwner) return;
    const m = reSplitMembers.find((x) => x.name === task.newOwner);
    if (m && m.id) b.update(doc(col(groupId, "tasks"), task.id), { owner_id: m.id });
  });
  try { await b.commit(); } catch (err) { return $("#reSplitStatus").textContent = t("boardSaveErr") + err.message; }
  $("#reSplitDialog").close();
  toast(t("tasksReassigned"));
  location.reload();
}

// ---------- Install as app (PWA) ----------
let deferredPrompt = null;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredPrompt = e;
  $("#installBtn").classList.remove("hidden");
});
$("#installBtn").onclick = async () => {
  if (!deferredPrompt) return;
  deferredPrompt.prompt();
  const { outcome } = await deferredPrompt.userChoice;
  if (outcome === "accepted") toast(t("installDone"));
  deferredPrompt = null;
  $("#installBtn").classList.add("hidden");
};
window.addEventListener("appinstalled", () => { deferredPrompt = null; $("#installBtn").classList.add("hidden"); });
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => { navigator.serviceWorker.register("sw.js").catch(() => {}); });
}

// ---------- Dark mode ----------
function currentTheme() {
  const saved = lsGet("gk_theme");
  return saved === "dark" || saved === "light" ? saved
    : window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
function applyTheme() {
  document.documentElement.setAttribute("data-theme", currentTheme());
  const lbl = $("#themeBtn span");
  if (lbl) lbl.textContent = currentTheme() === "dark" ? "☀️ " + t("lightMode") : "🌙 " + t("darkMode");
}
$("#themeBtn").onclick = () => { lsSet("gk_theme", currentTheme() === "dark" ? "light" : "dark"); applyTheme(); };

// ---------- Board spotlight tour ----------
const TOUR_STEPS = [
  { sel: "#aiBtn", title: "tourT1", text: "tourD1" },
  { sel: "#shareBtn", title: "tourT2", text: "tourD2" },
  { sel: ".col[data-status='todo'] article.task .go", title: "tourT3", text: "tourD3", fallback: ".col[data-status='todo'] article.task" },
  { sel: "#moreMenu > summary", title: "tourT4", text: "tourD4" },
  { sel: "#kakiBtn", title: "tourT5", text: "tourD5" },
];
let tourIdx = 0, tourActive = false, tourListenersOn = false;

// A valid target: in the DOM, rendered with a box, and not hidden.
function tourFindTarget(step) {
  for (const sel of [step.sel, step.fallback].filter(Boolean)) {
    for (const el of document.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && el.offsetParent !== null && getComputedStyle(el).visibility !== "hidden") return el;
    }
  }
  return null;
}

// Cut-out exactly around the target (+6px); tooltip beside it, flipping
// above/below/left/right so it is always fully inside the viewport (12px margin).
function tourLayout() {
  const step = TOUR_STEPS[tourIdx] || {};
  const target = tourFindTarget(step);
  const hole = $("#tourHole"), tip = $("#tourTip");
  if (!target || !hole || !tip) return;
  const r = target.getBoundingClientRect();
  const PAD = 6, MARGIN = 12, GAP = 12;
  hole.style.left = (r.left - PAD) + "px";
  hole.style.top = (r.top - PAD) + "px";
  hole.style.width = (r.width + PAD * 2) + "px";
  hole.style.height = (r.height + PAD * 2) + "px";

  const tw = tip.offsetWidth, th = tip.offsetHeight;
  const vw = innerWidth, vh = innerHeight;
  let left = r.left + r.width / 2 - tw / 2;   // preferred: below, centred
  let top = r.bottom + PAD + GAP;
  if (top + th > vh - MARGIN) top = r.top - PAD - GAP - th;          // no room below -> above
  if (top < MARGIN) {                                                 // no room above either -> side
    top = Math.max(MARGIN, Math.min(r.top, vh - MARGIN - th));
    if (r.right + PAD + GAP + tw < vw - MARGIN) left = r.right + PAD + GAP;      // right
    else if (r.left - PAD - GAP - tw > MARGIN) left = r.left - PAD - GAP - tw;   // left
    else left = MARGIN;
  }
  left = Math.max(MARGIN, Math.min(left, vw - tw - MARGIN));
  top = Math.max(MARGIN, Math.min(top, vh - th - MARGIN));
  tip.style.left = left + "px";
  tip.style.top = top + "px";
}

function tourShow(i) {
  // skip steps whose target is missing or hidden
  let step = TOUR_STEPS[i];
  while (step && !tourFindTarget(step)) { i += 1; step = TOUR_STEPS[i]; }
  if (!step) return tourEnd();
  tourIdx = i;
  const target = tourFindTarget(step);
  const overlay = $("#tourOverlay");
  $("#tourTitle").textContent = `${i + 1}/${TOUR_STEPS.length} — ${t(step.title)}`;
  $("#tourText").textContent = t(step.text);
  $("#tourNext").textContent = i === TOUR_STEPS.length - 1 ? t("tourDone") : t("tourNext");
  overlay.classList.remove("hidden");
  tourActive = true;
  // scroll first, then measure once scrolling has settled
  target.scrollIntoView({ block: "center", behavior: "smooth" });
  requestAnimationFrame(function settle() {
    const y = scrollY, x = scrollX;
    requestAnimationFrame(() => {
      const still = Math.abs(scrollY - y) <= 1 && Math.abs(scrollX - x) <= 1;
      if (tourActive && !still) settle();   // scroll still animating — keep waiting
      else if (tourActive) tourLayout();    // settled — position the box
    });
  });
  if (!tourListenersOn) {
    tourListenersOn = true;
    window.addEventListener("resize", () => { if (tourActive) tourLayout(); });
    window.addEventListener("scroll", () => { if (tourActive) tourLayout(); }, { passive: true });
  }
  $("#tourNext").focus(); // keyboard users land on the primary action immediately
}
function tourEnd() {
  tourActive = false;
  $("#tourOverlay").classList.add("hidden");
  lsSet("gk_tour_seen", "1");
}
function startTour(force) {
  if (!groupId || viewOnly) return;
  if (!force && lsGet("gk_tour_seen")) return;
  tourIdx = 0;
  tourShow(0);
}
$("#tourNext").onclick = () => tourShow(tourIdx + 1);
$("#tourSkip").onclick = tourEnd;
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && tourActive) { e.preventDefault(); tourEnd(); }
});

// ---------- First-paint measurement (lazy-loading verification) ----------
// Logs startup timing to the console so before/after comparisons are possible.
window.addEventListener("load", () => {
  const nav = performance.getEntriesByType("navigation")[0];
  const paint = performance.getEntriesByType("paint");
  const fp = paint.find((p) => p.name === "first-paint");
  const fcp = paint.find((p) => p.name === "first-contentful-paint");
  const heavy = ["pdfjs", "mammoth", "docx"];
  const loaded = performance.getEntriesByType("resource")
    .filter((r) => heavy.some((h) => r.name.toLowerCase().includes(h)))
    .map((r) => ({ lib: r.name.split("/").slice(-2, -1)[0], ms: Math.round(r.duration) }));
  console.log(`[perf] first-paint=${fp ? Math.round(fp.startTime) : "?"}ms fcp=${fcp ? Math.round(fcp.startTime) : "?"}ms domContentLoaded=${nav ? Math.round(nav.domContentLoadedEventEnd) : "?"}ms heavyLibsAtStartup=${loaded.length === 0 ? "none ✓" : JSON.stringify(loaded)}`);
});

// ---------- Start ----------
// All init runs inside one guard: a throw anywhere must surface as a visible
// error message, never a half-wired page that spins forever.
// button icons: prepended inline SVGs (labels stay, emoji removed)
function applyButtonIcons() {
  const map = { aiBtn: "split", shareBtn: "share", viewShareBtn: "eye", icsBtn: "cal", digestBtn: "digest", meetBtn: "meet",
    healthBtn2: "health", contribBtn2: "contrib", notifBtn: "bell", reportBtn: "report", dupBoardBtn: "dup",
    minutesBtn: "minutes", weeklyBtn: "digest", milestonesBtn: "milestone", stuckBtn: "stuck" };
  for (const [id, ic] of Object.entries(map)) {
    const btn = document.getElementById(id);
    if (!btn || !ic || btn.querySelector("svg")) continue; // already iconed
    btn.textContent = btn.textContent.replace(/^[^\p{L}\p{N}]+\s*/u, "").trim();
    btn.innerHTML = icon(ic) + "<span>" + btn.textContent + "</span>";
  }
}
function startApp() {
$("#langBtn").onclick = () => setLang(lang === "bm" ? "en" : "bm");
applyLang();
applyTheme();
$("#signInBtn").onclick = doSignIn;
$("#signInBtn2").onclick = doSignIn;
$("#signOutBtn").onclick = doSignOut;
if (groupId) {
  $("#boardView").classList.remove("hidden");
  $("#kakiBtn").classList.remove("hidden");
  if (viewOnly) {
    // Read-only share: hide everything that edits, generates or chats
    ["#taskForm", "#myTasksBtn", "#aiBtn", "#kakiBtn", "#editBoardBtn", "#contribBtn", "#healthBtn", "#moreMenu", "#shareBtn", "#stuckBtn", "#stuckBanner"].forEach((s) => $(s)?.classList.add("hidden"));
    document.body.classList.add("viewOnly");
    $("#viewBadge").classList.remove("hidden");
  }
  $("#taskForm").addEventListener("submit", addTask);
  $(".board").addEventListener("click", onBoardClick);
  $(".board").addEventListener("change", onBoardChange);
  $("#shareBtn").onclick = copyInvite;
  $("#viewShareBtn").onclick = async () => {
    const url = location.origin + location.pathname + "?g=" + encodeURIComponent(groupId) + "&view=1";
    try { await navigator.clipboard.writeText(url); toast(t("viewShareCopied")); }
    catch { prompt(t("copyThisLink"), url); }
  };
  $("#myTasksBtn").onclick = toggleMyTasks;
  const gotoFirstAlert = () => {
    const bar = $("#alertBar");
    const card = bar.dataset.first && document.querySelector(`article.task[data-id="${bar.dataset.first}"]`);
    if (card) { card.scrollIntoView({ behavior: "smooth", block: "center" }); card.classList.add("flash"); setTimeout(() => card.classList.remove("flash"), 1600); }
  };
  $("#alertBar").onclick = gotoFirstAlert;
  $("#alertBar").onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); gotoFirstAlert(); } };
  $("#digestBtn").onclick = openDigest;
  $("#digestCopy").onclick = copyDigest;
  $("#digestWA").onclick = waDigest;
  $("#meetBtn").onclick = openMeet;
  $("#meetSave").onclick = saveMeet;
  $("#meetWA").onclick = proposeMeet;
  $("#icsBtn").onclick = exportIcs;
  $("#stuckBtn").onclick = openStuckDialog;
  $("#stuckSend").onclick = sendStuckSignal;
  watchStuckSignals();
  $("#minutesBtn").onclick = () => { openDialogSel("#minutesDialog"); $("#minutesStatus").textContent = ""; };
  $("#minutesGo").onclick = runMinutes;
  $("#minutesApply").onclick = applyMinutes;
  $("#weeklyBtn").onclick = runWeekly;
  $("#weeklyCopy").onclick = copyWeekly;
  $("#commentSend").onclick = sendComment;
  $("#commentsClose").onclick = () => { commentsTaskId = null; $("#commentsDialog").close(); };
  $("#depsSave").onclick = saveDeps;
  $("#linkAdd").onclick = addLink;
  $("#linksList").addEventListener("click", (e) => { const del = e.target.closest("[data-lnk-del]"); if (del) removeLink(+del.dataset.lnkDel); });
  $("#linkUrl").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addLink(); } });
  $("#milestonesBtn").onclick = openMilestones;
  $("#msAdd").onclick = addMilestone;
  $("#msList").addEventListener("click", (e) => { const del = e.target.closest("[data-ms-del]"); if (del) delMilestone(del.dataset.msDel); });
  $("#milestoneBar").addEventListener("click", (e) => { const chip = e.target.closest(".msChip"); if (chip) { showView("timeline"); } });
  $("#remindSet").onclick = remindConfirm;
  $("#timeToggle").onclick = toggleTimer;
  $("#timeAdd").onclick = addManualTime;
  $("#dupBoardBtn").onclick = duplicateBoard;
  $("#notesEditBtn").onclick = async () => {
    if (!notesEditing) { notesEditing = true; renderNotes(); $("#notesText").focus(); }
    else {
      notesEditing = false;
      await saveNotes();
      notesText = $("#notesText").value;
      $("#notesView").innerHTML = notesText ? mdRender(notesText) : `<div class="empty">${t("notesEmpty")}</div>`;
      $("#notesEditBtn").textContent = t("notesEdit");
      document.querySelector(".notesEditWrap").classList.toggle("editing", false);
    }
  };
  $("#notesText").addEventListener("input", notesInput);
  ["#filterPrio", "#filterTag", "#filterMember"].forEach((s) => $(s)?.addEventListener("change", (e) => {
    filters = { prio: $("#filterPrio").value, tag: $("#filterTag").value, member: $("#filterMember").value };
    render();
  }));
  $("#filterClear")?.addEventListener("click", () => {
    filters = { prio: "", tag: "", member: "" };
    $("#filterPrio").value = ""; $("#filterTag").value = ""; $("#filterMember").value = "";
    render();
  });
  $("#notifBtn").onclick = toggleNotifs;
  updateNotifBtn();
  // reminder poller: checks due/overdue/local reminders every 60s while the app is open
  if (!notifTimer) notifTimer = setInterval(() => { checkReminders(); runOverdueAutomation(); }, 60000);
  checkReminders(true);
  $("#kakiBtn").onclick = () => toggleKaki();
  $("#kakiClose").onclick = () => toggleKaki(false);
  $("#kakiForm").addEventListener("submit", (e) => { e.preventDefault(); const q = e.target.q.value.trim(); if (!q) return; e.target.reset(); askKaki(q); });
  document.querySelectorAll("[data-kaki-q]").forEach((chip) => { chip.onclick = () => askKaki(chip.textContent.trim()); });
  $("#contribBtn").onclick = openContrib;
  $("#contribBtn2")?.addEventListener("click", () => { $("#moreMenu").removeAttribute("open"); openContrib(); });
  $("#contribCopy").onclick = copyContrib;
  $("#healthBtn").onclick = openHealth;
  $("#healthBtn2")?.addEventListener("click", () => { $("#moreMenu").removeAttribute("open"); openHealth(); });
  $("#healthList").addEventListener("click", (e) => { const b = e.target.closest("[data-nudge]"); if (b) openNudge(b.dataset.nudge); });
  $("#nudgeAgain").onclick = () => openNudge(nudgeMember.id, true);
  $("#nudgeSend").onclick = sendNudge;
  $("#reSplitSave").onclick = saveReSplit;
  $("#editBoardBtn").onclick = openEditBoard;
  $("#editBoardSave").onclick = saveBoardEdits;
  $("#editBoardForm").addEventListener("submit", (e) => { e.preventDefault(); saveBoardEdits(); });
  $("#setupShare").onclick = copyInvite;
  $("#setupHide").onclick = () => { lsSet(setupKey(), "hidden"); updateSetup(); };
  if (!lsGet("gk_guide_seen")) setTimeout(openGuide, 600);
  // close any open ••• menu when tapping elsewhere
  document.addEventListener("click", (e) => document.querySelectorAll("details.more[open], details.moreMenu[open]").forEach((d) => { if (!d.contains(e.target)) d.open = false; }));
  $("#aiBtn").onclick = () => openDialogSel("#aiDialog");
  $("#aiGo").onclick = aiGenerate;
  $("#aiAdd").onclick = aiAdd;
  $("#aiFile").addEventListener("change", (e) => onFilePicked(e.target.files[0]));
  ["dragover", "dragleave", "drop"].forEach((ev) => $("#drop").addEventListener(ev, (e) => {
    e.preventDefault(); $("#drop").classList.toggle("over", ev === "dragover");
    if (ev === "drop") onFilePicked(e.dataTransfer.files[0]);
  }));
  $("#checkGo").onclick = runCheck;
  $("#checkSavePart").onclick = saveMyPart;
  $("#checklistRedo").onclick = () => openChecklist(clTaskId, true);
  $("#clAddBtn").onclick = addChecklistItem;
  $("#clAddText").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); addChecklistItem(); } });
  $("#checklistBody").addEventListener("change", (e) => {
    const el = e.target.closest("[data-cl-i]"); if (!el) return;
    toggleChecklistItem(+el.dataset.clI, el.checked);
  });
  $("#reportBtn").onclick = openReport;
  $("#reportGo").onclick = buildReport;
  $("#rubricGo").onclick = runRubricCheck;
  $("#simGo").onclick = runSimilarityCheck;
  $("#rubricFile").addEventListener("change", (e) => onRubricFilePicked(e.target.files[0]));
  ["dragover", "dragleave", "drop"].forEach((ev) => $("#rubricDrop").addEventListener(ev, (e) => {
    e.preventDefault(); $("#rubricDrop").classList.toggle("over", ev === "dragover");
    if (ev === "drop") onRubricFilePicked(e.dataTransfer.files[0]);
  }));
  $("#checkFile").addEventListener("change", (e) => onCheckFilePicked(e.target.files[0]));
  ["dragover", "dragleave", "drop"].forEach((ev) => $("#checkDrop").addEventListener(ev, (e) => {
    e.preventDefault(); $("#checkDrop").classList.toggle("over", ev === "dragover");
    if (ev === "drop") onCheckFilePicked(e.dataTransfer.files[0]);
  }));
  $("#aiPreview").addEventListener("input", (e) => { const el = e.target.closest("[data-ai]"); if (el) aiTasks[el.dataset.ai][el.dataset.k] = el.value; });
  loadBoard();
} else {
  $("#createView").classList.remove("hidden");
  $("#boardList").addEventListener("click", (e) => { const b = e.target.closest("[data-forget]"); if (b) forgetBoard(b.dataset.forget); });
  $("#createForm").addEventListener("submit", createGroup);
  $("#createFile").addEventListener("change", (e) => onCreateFilePicked(e.target.files[0]));
  ["dragover", "dragleave", "drop"].forEach((ev) => $("#createDrop").addEventListener(ev, (e) => {
    e.preventDefault(); $("#createDrop").classList.toggle("over", ev === "dragover");
    if (ev === "drop") onCreateFilePicked(e.dataTransfer.files[0]);
  }));
  $("#demoBtn").onclick = createDemoBoard;
  renderMyWork();
}
}
try { startApp(); } catch (e) {
  console.error(e);
  const view = $(groupId ? "#boardView" : "#createView") || document.body;
  view.innerHTML = `<p class='card stateErr'>${t("loadError")}</p>`;
  document.body.classList.remove("boardLoading");
}
