# AI Workbench

AI Workbench is a desktop chat app for Windows. Everyday questions are answered by a local AI on your laptop's graphics card, at no Claude cost. Harder work goes to Claude through your existing Claude subscription. You can import your Claude Code projects, your claude.ai chats and your My Files folders, and run several Claude agents side by side inside a project.

## Install

Run `dist\AI Workbench Setup 1.0.0.exe`. It installs for your Windows account only and adds a Start-menu entry. No desktop icon is added, so your desktop keeps just the one folder.

The installer isn't code-signed, so Windows SmartScreen may show "Windows protected your PC". If it does, choose **More info**, then **Run anyway**.

The app needs two other programs, and both are already on this laptop:
- **Ollama**, which runs the local AI. It needs the models `qwen3:4b` and `nomic-embed-text`. If either is missing, the Home page shows a download button.
- **Claude Code**. The app uses the copy inside the VS Code extension, so it's signed in with your Claude subscription.

## How messages are routed

Every chat has four modes:

| Mode | Where messages go |
|---|---|
| **Auto** (default) | The router reads each message and decides. Simple questions, summaries, translations and definitions go to the local AI. Medium tasks go to Claude Haiku. Coding, complex work and anything needing current information go to Claude Sonnet, with web search when needed. |
| **Local** | Always the local AI. |
| **Claude** | Always Claude Sonnet. |
| **Claude max** | Always Claude Opus. |

Every reply shows which model answered and why. Under a local answer, **Check with Claude** asks Claude Haiku to verify and improve it.

## How it saves your Claude usage

- **Lean mode for chats.** Normal chats skip Claude Code's built-in coding instructions and tools. A new Claude chat then costs about 1,000 tokens instead of about 90,000.
- **Local routing.** Simple messages never reach Claude.
- **Attachments** can be text files, code, Word (.docx) or PDF. PDF text is extracted locally. Scanned PDFs, which are images of pages, are flagged because they have no readable text.
- **Trimmed attachments.** Before a long file goes to Claude, the local AI keeps only the passages relevant to your question.
- **Condensed history.** When a conversation moves to Claude, the local AI summarises the earlier turns first.
- **Project search.** When you index a project, only the relevant snippets of your files are sent with each question.
- **Usage display.** The sidebar and Home page show your weekly and 5-hour plan usage as reported by Claude.

## Voice

Press **Speak** (or Ctrl+Space) in any message box and talk. Press it again to stop, or Esc to cancel. The text appears in the box for you to check, and **Settings > Voice** can send it straight away instead.

Speech is turned into text on this laptop with Whisper, so audio never leaves it. The first use downloads the speech model once: 133 MB for Standard, or 390 MB for High accuracy. A 6-second sentence takes about 1.6 seconds.

## Projects, teams and agents

- **Projects** are folders on your computer, or claude.ai projects from your export.
- A **team** is a Lead plus specialist agents for one kind of work. Four teams come ready:

  | Team | Lead | Members |
  |---|---|---|
  | Software | Tech Lead | Researcher, Developer, Tester, Reviewer, Doc Writer |
  | Product | Product Lead | User Researcher, Data Analyst, Spec Writer, UX Designer, Researcher |
  | Career | Career Coach | Job Scout, Resume Tailor, Outreach Writer, Profile Coach |
  | Content | Content Lead | Script Writer, Article Writer, Animator, Researcher, Browser Operator |

- **Teams** shows each team as an org chart. Click any agent to see and change its role, instructions, skills, Claude Code skills, tools, model and Chrome access, and what it has learned. You can make new agents and new teams, and one agent can be in several teams.
- On a **project page**, deploy one or more teams, then **Give a team a job**. The Lead plans the job, hands parts to members, checks their work and reports who did what. The chat shows the hand-offs live as a diagram: who is working, what they're doing now and what they handed back.
- **Learning.** After each team job the local AI suggests up to three lessons, such as a command that works in this project. They wait on the Teams page. Nothing is learned until you choose **Approve**, and you can edit a lesson first or **Forget** it later.
- **Permissions** apply to the whole job:

  | Permission | What the agents can do |
  |---|---|
  | Read only | Read files and plan |
  | Can edit files | Edit files, and run the commands in **Settings > Commands agents may run** (test runners and git status/diff/log by default) |
  | Full access | Run any command without asking |

- **Chrome.** The Browser Operator, or any agent whose **Chrome** box is ticked, works in your Chrome through the Claude in Chrome extension: it can open sites, fill forms and upload files such as videos. It uploads as Private or Draft, and it stops to ask you in the chat before anything is published, posted or sent. It never types passwords: it lets Chrome's own password manager fill saved logins, and asks you to sign in when nothing is saved. Your passwords are never sent to Claude.
- Single agents without a team still work as before. Several jobs can run at once, and sessions imported from Claude Code can be continued with their full earlier context.

## Schedule

**Schedule** runs a team job by itself once, every day, on weekdays or every week, at a time you choose. On a project page, write the job and choose **Schedule…**. Jobs run while AI Workbench is open. Tick **Start AI Workbench with Windows** so it opens, minimised, when you sign in. A job missed while the laptop was off runs at the next start if it was due in the last 12 hours.

## Import

| Source | How |
|---|---|
| Claude Code | **Import > Import Claude Code projects** reads every session on this laptop. |
| claude.ai | claude.ai has no API for chats or Projects, so this uses its official export. Choose **Import > Export from claude.ai**, click **Export data** there, and download the zip from the email. AI Workbench watches your Downloads folder and imports it by itself: chats, Projects, their instructions and documents. Export again whenever you like; new chats are added and changed ones are updated. |
| My Files | **Import** lists the folders on your Desktop's My Files. Tick the ones you want and choose **Add selected**. |

## Where your data is

Chats, settings and indexes are stored in `%APPDATA%\AI Workbench`, which OneDrive doesn't sync. The local AI runs entirely on this laptop. Messages that go to Claude are processed by Anthropic, as in the Claude app.

## Developers

```powershell
cd desktop
npm install
npm start                           # run from source
npm test                            # backend smoke test
node test/features.js --agent       # imports plus a real agent edit (uses a little Claude usage)
node test/audit-import.js           # checks the Claude Code import against the files on disk
node test/voice.js clip.wav         # local speech-to-text on a 16 kHz WAV
# Packaged-app checks: "AI Workbench.exe" --data <dir> --voicetest clip.wav | --teamtest <folder> [--job "..."]
npm run dist                        # build dist\AI Workbench Setup x.y.z.exe
```
