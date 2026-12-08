# TripSplit — Problem Statement (GDG IIT Patna × Hack2Skill, Prompt Wars)

Plaintext copy of `TripSplit_PromptWarsPS_GDG.pdf`.

**Build and deploy a collaborative group trip planner with multi-stop routes and smart expense settlement.**

## 1. Background

Group trips are fun to plan and painful to settle. Plans live in chat groups, costs live in someone's notes app, and at the end of the trip one person spends hours working out who owes whom. Real trips are also rarely a simple A to B journey. They have several stops, different modes of travel, and friends who join late, leave early, or skip certain parts of the trip.

## 2. Problem Statement

Design, build and deploy a working web application, individually, within a 1-day hackathon, where a group of people can:

1. **Plan** — a trip route with multiple stops and a mode of travel between them.
2. **Collaborate** — on the trip, including people who join or leave mid-trip.
3. **Track** — shared expenses as the trip progresses.
4. **Settle** — get a fair, automatic cost analysis and settlement at the end.

## 3. Objectives

- Build a real multi-user, collaborative web app, not a single-user form.
- Model realistic trips: multi-stop routes with different travel modes.
- Handle realistic expense-splitting logic, including late joiners and partial participation.
- Produce a clear, fair end-of-trip analysis with minimal settlement payments.
- Deliver a good-looking, responsive frontend and a live public deployment.
- Go beyond the minimum: additional useful features earn extra points.

## 4. Core Requirements (Must-Have)

### 4.1 Trip and group management

1. Create a trip with name, origin, destination, dates and base currency.
2. Invite others via a shareable link or join code.
3. People can join an ongoing trip at any time. The system records the join date/time.
4. People can be marked as left/inactive from a given point, so they are not charged for later expenses.
5. At least two roles: Trip Admin (manages members and trip settings) and Member.
6. Multiple users must see the same trip data. Changes made by one person must be visible to others (real-time sync is a bonus; refresh-based sync is the minimum).

### 4.2 Route planning with multiple stops

1. The route must support an origin, a destination and any number of intermediate stops, not just a single A-to-B journey.
2. Users can add, remove, edit and reorder stops at any time, including adding a stop in the middle of an already planned route.
3. For the journey between every two consecutive stops, users must be able to select a mode of travel. Minimum modes: car/cab, bus, train, flight, bike/two-wheeler, walking. Different journeys can use different modes.
4. Each stop can carry: planned arrival/departure date and time, duration of stay, and notes.
5. The route must be shared by the whole group, and changes to it must be visible to all members.

### 4.3 Expense tracking

1. Add an expense with: title, amount, category (stay, food, transport, activities, shopping, other), date, who paid (one person) and which people it is split among.
2. Support these split types: Equal split among selected people, and Exact amounts per person.
3. Late joiner rule: a person who joins on Day 3 must not be automatically charged for Day 1 and 2 expenses. By default, they are only included in expenses dated on or after their join time. The Admin may explicitly include them in an earlier expense. The same logic applies to people who leave early.
4. Inherent/fixed costs known in advance (hotel booking, cab, rental, tickets) can be entered up front along with the list of people who must pay.
5. Rounding must be handled so that the split amounts always add up exactly to the expense total.

### 4.4 Live balances

Show each person's running net balance (who is owed, who owes) at any point in the trip.

### 4.5 End-of-trip analysis and settlement

When the trip is closed, the app must generate and display on screen:

1. Total trip cost and per-person spend.
2. Category-wise breakdown (charts expected).
3. Day-wise spending trend.
4. Who paid how much vs. how much each person actually consumed.
5. Settlement plan showing exactly who pays whom and how much, using a minimised number of transactions (debt simplification).

### 4.6 Frontend and experience

- Modern, clean, visually appealing UI with a consistent design system (colours, typography, spacing).
- Fully responsive (mobile first is encouraged, since trip members will use phones).
- Meaningful loading states, empty states and error messages.
- Easy, quick expense entry (only a few taps) and easy route editing.

### 4.7 Deployment

The app must be live on a public URL, with the GitHub code linked.

## 5. Edge Cases the App Must Handle

| Scenario | Expected Behaviour |
|---|---|
| Person joins mid-trip | Not charged for earlier expenses unless explicitly included |
| Person leaves early | Not charged for expenses after their exit |
| Expense split among only some people | Only those people are affected |
| Same person pays and is part of the split | Their own share is not counted as owed to themselves |
| Amounts that don't divide evenly | Rounding handled so totals always match exactly |
| Circular debts (A→B→C→A) | Simplified in the final settlement |
| Two people editing at the same time | No data loss or corruption |
| New stop added between two existing stops | Route order updates correctly for everyone |
| Travel mode changed between two stops | The new mode is saved and shown for that journey |

## 6. Extra Features and Scoring

Section 4 earns the base score. The more creative and useful features you add on top, the better your score will be. Quality and usefulness matter more than quantity. Features must work on the deployed site and be listed in the README.

## 7. Technical Guidelines

- Stack: free choice (e.g., React/Next.js + Firebase/Supabase, MERN, Django, Flask).
- Database: required for persistence (Firebase, Supabase, MongoDB, PostgreSQL, etc.).
- LLM and Maps APIs are optional. Free tiers are recommended.
- API keys must not be committed. Use environment variables and provide a `.env.example` file.
- Expense and settlement logic must be deterministic code, not LLM output. An LLM, if used, is for suggestions only, never for calculating money.
- If external APIs are used, handle limits and failures gracefully so the core app keeps working.
- Deploy on Vercel, Netlify, Render, Railway, Firebase Hosting or similar, and keep it live until [evaluation end date].

## 8. Deliverables

1. Deployed website URL (the main flow must be accessible to evaluators; a pre-filled demo trip is recommended).
2. GitHub repository link containing: complete source code; a README.md covering overview, features, tech stack, setup steps, environment variables (if any), how the late-joiner and settlement logic works, a list of extra features implemented, and screenshots; and `.env.example` (if any keys are used).
3. [Optional] Demo video (2 min) showing a multi-stop trip with a late joiner, expenses, and the final settlement.

## 9. Sample Scenario (Illustrative)

1. Aman creates "Rajasthan Trip" (Day 1-6) with the route Delhi → Jaipur → Pushkar → Udaipur, and invites Riya and Karan via a link.
2. He sets the travel modes: Delhi → Jaipur by train, Jaipur → Pushkar by cab, Pushkar → Udaipur by bus.
3. Aman adds the Jaipur hotel booking (₹9,000) as a fixed cost shared by the three.
4. Riya pays ₹2,400 for dinner in Jaipur on Day 2, split equally among all three.
5. On Day 3, the group adds a new stop, Ajmer, between Jaipur and Pushkar. The route updates for everyone.
6. On Day 4, Neha joins via the link. The app records her join date.
7. Karan pays ₹1,200 for a scooter rental on Day 4, split among all four. Neha is not charged for the Day 2 dinner or the Jaipur hotel.
8. (Extra) The app suggests travel times, places to visit and local food for each stop, or shows the route on a map.
9. On Day 6 the Admin closes the trip. The app shows total spend, per-person spend, and category-wise and day-wise charts, plus a minimised settlement such as: Karan pays Aman ₹X; Neha pays Riya ₹Y.

## 10. Rules and Constraints

- This is a solo competition. Each participant must build and submit their own project.
- Code must be written during the 1-day event window. Open-source libraries and boilerplate are allowed if declared.
- Plagiarism leads to disqualification.
- Exposed API keys or secrets in the repo may lead to penalties.
- Dead or non-working deployment links will be scored on code and demo only, with a significant penalty.
- No submissions after the deadline.
- Evaluators may run hidden test scenarios from Section 5 on the live site.
- Extra features will be scored only if they work on the deployed site and are listed in the README.

## 11. Timeline

| Milestone | Time |
|---|---|
| Problem statement release / kick-off | 7th Dec, 09:00 IST |
| Submission deadline | **8th Dec, 18:00 IST** |
