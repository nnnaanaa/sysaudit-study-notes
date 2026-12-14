# SysAudit Study Notes

A practice app for the morning part II (午前Ⅱ) of the Japanese Systems Auditor Examination (システム監査技術者試験, AU). It runs on Cloudflare Workers + D1 and sits behind Cloudflare Access, so your answer history follows you across devices. The UI and the questions are in Japanese.

## Features

- **425 past questions**: 午前Ⅱ from 令和7年度 (2025) back to 平成21年度 (2009), 25 per year, each with an explanation
- **Question modes**: random, not yet answered, wrong last time, weak first, and flagged
- **Weak first**: questions you got wrong last time, often get wrong, or have not seen for a while come up more often
- **Mock exam**: 25 questions in 40 minutes, as in the real exam. Move freely between questions and change answers; nothing is graded until you submit (or time runs out). The result shows the score against the 60% pass line, a per-category breakdown, and every question with its explanation. A reload resumes the exam
- **Search**: find questions by keyword (several words must all match) in the question, choices, explanation or your own note, then solve one or all of the results
- **Notes**: write your own note on any question (up to 2,000 characters). It is saved as you type and shown whenever the question comes up again
- **Mistake analysis**: after you answer, see how often you have got the question right and which wrong choice you picked. The home screen lists the questions you keep getting wrong, with the wrong choice you pick most often
- **Frequently asked questions**: many questions come back in later years with small changes. They are grouped automatically (77 groups, 184 questions); the home screen lists them by how often they appeared, each question shows how many times it has been asked, and you can solve them in that order
- **Basics course** (基礎講座, in the header menu): 11 chapters that teach the core of system auditing from the basics (what an audit is, the audit standards, planning, procedures and evidence, CAAT, reporting, internal control, IT controls, outsourcing, and what to look at for each audit target). Each chapter has tables, exam points, read-aloud audio, links to the glossary, and past questions to check what you learned. You can mark a chapter as read; the home screen shows how far you are
- **Glossary**: 130 terms that often appear in the questions and explanations, each with a short description and links to the related questions. After you answer, the terms in that question are shown and open the glossary
- **Exam date and daily goal**: set the exam date and how many questions to answer per day; the home screen shows the days left and today's progress
- **Progress charts**: answers per day (30 days), weekly accuracy per category (12 weeks) and mock-exam scores, each with a table view
- **Year filter**: tick any combination of years to practise
- **Flags in three colours** (blue, yellow, red): use them however you like, then practise one colour at a time
- **Outdated-content warnings**: questions whose laws or standards have changed since the exam (e.g. システム監査基準 revised in 2023, ITIL 4, 下請法 → 取適法) show a note before you answer, without giving the answer away
- **Stats**: overall and per-category / per-year accuracy
- **Read aloud**: play the question (with its choices) or the explanation, at 1.0×–2.0× speed. The audio is made in advance with VOICEPEAK (see below)
- Keyboard: `1`–`4` to answer, `Enter` for the next question, `B` / `Y` / `R` to toggle flags, `Shift`+`1`–`4` to strike out a choice, `V` to play / stop the audio, `←` / `→` to move between questions in a mock exam
- Light and dark themes

> The explanations were written for this app and are **not official**. The warnings reflect the situation as of December 2026.

## Layout

| Path | Contents |
| --- | --- |
| `src/index.js` | Worker: Access JWT verification and the API |
| `public/` | Front end (HTML / JS / CSS), served as static assets |
| `public/img/q/` | Figures for questions that need one |
| `migrations/` | D1 schema |
| `seed/data/*.json` | Past questions, one file per year |
| `scripts/build-seed.mjs` | Builds `seed/questions.sql` from `seed/data/` |
| `scripts/notices.mjs` | Rules that attach outdated-content warnings |
| `scripts/related.mjs` | Groups repeated questions and links glossary terms to questions |
| `seed/glossary.json` | Glossary terms and descriptions |
| `seed/lessons.json` | The chapters of the basics course; practice questions are picked from past questions about each chapter's glossary terms |
| `scripts/build-audio.mjs` | Makes the read-aloud audio with VOICEPEAK |
| `scripts/tts-readings.mjs` | Text clean-up and a pronunciation list for the audio |
| `scripts/test-api.mjs` | API tests (`npm run test:api`) |
| `wrangler.jsonc` | Worker, D1 and Access settings |

### API

All endpoints require a signed-in user.

| Method and path | Purpose |
| --- | --- |
| `GET /api/me` | Whether you are signed in (never returns the email address) |
| `GET /api/years` | Years and question counts |
| `GET /api/next?mode=random\|unanswered\|wrong\|flagged\|weak&year=R07,R06&flag=blue,red&category=&exclude=` | Next question (without the answer) |
| `POST /api/answers` `{ questionId, chosen }` | Grade and record an answer |
| `POST /api/flags` `{ questionId, color, on }` | Set or clear a flag (`blue` / `yellow` / `red`) |
| `GET /api/stats` | Stats and flag counts |
| `GET /api/question?id=R07-01` | One question (without the answer) |
| `GET /api/search?q=SLA 内部統制` | Questions containing every word (up to 100) |
| `GET /api/exam?year=R07,R06` | 25 random questions for a mock exam (without answers) |
| `POST /api/exam` `{ answers: [{ questionId, chosen \| null }], durationSec, years }` | Grade a mock exam, record the answers and the score |
| `GET /api/progress` | Answers per day, weekly accuracy per category, mock-exam scores |
| `GET /api/mistakes` | Questions you keep getting wrong, with the wrong choice you pick most often (up to 30) |
| `PUT /api/notes` `{ questionId, text }` | Save a note (empty text deletes it; up to 2,000 characters) |
| `GET /api/frequent` | Questions asked two or more times, most frequent first, with your last result |
| `GET /api/glossary` | Glossary terms with their related questions |
| `GET /api/lessons` | Chapters of the basics course, with whether you read them and how many practice questions you got right |
| `GET /api/lesson?id=L01` | One chapter: its text, terms, practice questions (without answers), and the chapters before and after |
| `PUT /api/lesson-read` | Mark a chapter as read or unread (`{lessonId, read}`) |
| `GET /api/goal` | Exam date, daily goal, and today's answer count |
| `PUT /api/goal` `{ examDate: "YYYY-MM-DD" \| null, dailyGoal: 1–500 \| null }` | Set or clear the exam date and daily goal |

## Run locally

Create `.dev.vars` (it is git-ignored) so that local requests count as signed in:

```
DEV_USER=local-test
```

Then:

```
npm install
npm run db:init:local
npm run dev
```

### Tests

```
npm run test:api
```

It applies migrations to the local D1, starts its own `wrangler dev` on port 8799 as the user `api-test`, checks every mode and filter, flags, answers, the mock exam, search, progress and error responses, then stops the server. It never touches production.

Open http://localhost:8787.

## Deploy

Already set up for `sysaudit.nnnaanaa.com`. To deploy a change:

```
npm run deploy
```

Schema changes go in a new file under `migrations/`, then `npx wrangler d1 migrations apply sysaudit-db --remote`.

### First-time setup (for reference)

1. Create the database: `npx wrangler d1 create sysaudit-db`, and put its ID in `wrangler.jsonc`
2. Load the schema and questions: `npm run db:init:remote`
3. In Cloudflare Zero Trust:
   - Add **One-time PIN** as a login method
   - Add a **self-hosted** Access application for the domain in `routes`, with a policy that allows only your own email address
   - Copy the application's **Application Audience (AUD) Tag**
4. Set `ACCESS_TEAM_DOMAIN` and `ACCESS_AUD` under `vars` in `wrangler.jsonc`
5. `npm run deploy`

`workers.dev` and preview URLs are turned off so that the app can only be reached through Access.

## Adding questions

Each year lives in `seed/data/<year>.json` (e.g. `R07.json`). Copy the question text and choices from IPA's question booklet and the answers from IPA's answer key.

- `answers`: the correct choices from question 1 onwards as one string (e.g. `エエエア…`)
- `explanation`: the explanation shown after answering
- `image` / `imageAlt`: figures and tables are shown as images cut from IPA's question booklet, not rewritten as text. Put the image in `public/img/q/` (e.g. `R05-24.webp`) and write its content as text in `imageAlt`; that text is the alt text and is also read aloud, searched and used for the glossary
- `modified`: if you changed the question (e.g. turned a table of choices into text), say how; it is shown after the source
- `notice`: a per-question warning about outdated content (common cases are handled by the rules in `scripts/notices.mjs`)

Then build the SQL and load it (existing questions are overwritten):

```
npm run db:questions:local    # local
npm run db:questions:remote   # production
```

A new image also needs `npm run deploy`.

## Read-aloud audio

The audio is made on a Windows PC that has VOICEPEAK installed, and is **not in this repository** (`public/audio/` is git-ignored: generated voices are not for redistribution). `npm run deploy` uploads whatever is in `public/audio/`, so deploy from that PC; without the folder the site works and simply shows no audio buttons.

```
node scripts/build-audio.mjs                # all questions (about 3 hours; finished files are skipped)
node scripts/build-audio.mjs --only R07-01  # some questions
node scripts/build-audio.mjs --dry --year R07   # show the text that would be read
```

It reads at most 140 characters per VOICEPEAK call and caches each piece in `.audio-cache/`. To fix a mispronunciation, add the word to `scripts/tts-readings.mjs` and run the script again: only the changed pieces are remade. Then `npm run deploy`.

## Terms of use for IPA past questions

IPA permits using past questions without permission or fees, on condition that the source is stated (year, season, exam category, time slot and question number) and that any modification is noted. IPA has not given up its copyright. Every question in this app shows its source, and modified questions say how they were changed. See "試験の過去問題の使用方法" in IPA's exam FAQ for details.
