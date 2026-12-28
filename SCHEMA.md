# What Predctr's database holds

Every table and column, built from Predctr's own database setup files. "Sealed" means encrypted with AES-256-GCM: the
key is kept only in Predctr's server settings, never in the database, so a copy of the database can't be read.

## Tables with something about you

### alert_queue
Students with an alert waiting to go out.

| Column | What it holds |
|---|---|
| user_id | your account id |
| at | when it was queued |

### app_sessions
Your sign-ins to Predctr, one per device.

| Column | What it holds |
|---|---|
| token_hash | SHA-256 of the random token in your cookie (the token itself isn't kept) |
| user_id | your account id |
| created | when you signed in |
| expires | when it ends |
| how | whether it was opened with your PIN, a password only, or after waiting a day |
| what | the kind of browser, like "Chrome on Android" |

### badges
Top 10 share cards you made.

| Column | What it holds |
|---|---|
| code | the card's check code |
| user_id | your account id |
| board | which board |
| scope | section, campus or RR + EC |
| sem | semester |
| rank | your rank on it |
| what | Final ISA, SGPA or CGPA |
| at | when |

### class_watch
Today's classes of students with a linked widget, to know when to look for attendance. It says whether a class has been marked, never which way. Emptied every day.

| Column | What it holds |
|---|---|
| user_id | your account id |
| day | the date |
| sec | PESU's numbers for your class and section, so classmates share one look |
| c | the course code |
| s | when the class starts |
| e | when it ends |
| n | how many periods it has |
| got | how many of them are marked |
| state | waiting, due to be read, or finished |
| next | when to look next |
| asked | when PESU last answered for you |

### feedback
Reports you send from You → Report.

| Column | What it holds |
|---|---|
| id | a number |
| user_id | your account id |
| text | sealed (encrypted): what you wrote |
| created | when |
| reply | sealed (encrypted): the answer |
| replied | when it was answered |

### gifts
A thank-you from the owner to someone who supported Predctr: Premium free or at half price.

| Column | What it holds |
|---|---|
| user_id | your account id |
| pct | free or half price |
| note | what the owner typed to find you, sealed |
| made | when it was given |
| seen | when you first saw it |
| used | when you took it |

### login_attempts
Wrong-password counts, to stop guessing.

| Column | What it holds |
|---|---|
| srn | a keyed fingerprint of the SRN or the network address (never either one itself) |
| fails | wrong tries in the window |
| window_start | when the 15-minute window began |

### meta
Settings: the college calendar, ESA dates, the prediction model, one sealed copy of the owner's dashboard counts, and which accounts have Study turned on.

| Column | What it holds |
|---|---|
| k | the setting's name |
| v | its value. For Study: the random ids of the accounts that have it, with no name or SRN |

### pay_orders
Premium orders you started. Ones never paid are deleted within 14 days. No UPI ID, card or bank detail.

| Column | What it holds |
|---|---|
| id | a random order number |
| user_id | your account id |
| sem | the semester it's for |
| amount | the price in paise |
| via | which way to pay: Cashfree, Paytm or a QR |
| proof | what confirmed the payment |
| status | waiting, failed, paid or refunded |
| created | when you started it |
| paid | when the payment was confirmed |
| checked | when the payment company was last asked |
| next | when to ask it again |

### premium
Who has Premium.

| Column | What it holds |
|---|---|
| user_id | your account id |
| sem | the semester it lasts through |
| since | when it opened |
| ends | when it ends |

### push_subs
Devices that get your alerts.

| Column | What it holds |
|---|---|
| endpoint | the address your browser gave for alerts |
| user_id | your account id |
| created | when alerts were turned on |
| seen | when the device last checked in |
| last_status | what the alert service last said |
| last_sent | when an alert was last sent |
| fails | failed sends in a row |
| pushed | when an alert was last sent |
| shown | when the device last showed one |
| receipts | whether the device reports alerts it shows |
| retried | when a failed alert was retried |

### rank_cache
Saved leaderboards, rebuilt every 30 minutes.

| Column | What it holds |
|---|---|
| grp | class or department |
| sem | semester |
| at | when |
| json | sealed (encrypted): the board |

### signin_waits
Someone with your password but not your PIN, waiting a day to come in, so your phones can stop them.

| Column | What it holds |
|---|---|
| key | SHA-256 of the random key that browser holds |
| user_id | your account id |
| what | the kind of browser, like "Chrome on Android" |
| asked | when they asked |
| ready | when they may come in |
| stopped | when you said no |

### standings
Numbers used to rank you, under your random id.

| Column | What it holds |
|---|---|
| user_id | your account id |
| sem | semester |
| code | course code, or SGPA / CGPA |
| fi | the number ranked (Final ISA, SGPA or CGPA) |
| official | whether PESU posted it |
| n_courses | how many courses that semester |
| sec | PESU's id for your section that semester |
| cyc | P or C cycle in the first year |
| ex | the exact Final ISA before rounding, to settle ties |

### tag_reports
Reports about a Top 10 tag.

| Column | What it holds |
|---|---|
| key | the reported tag |
| by | the account id of who reported it |
| at | when |

### user_data
Your PESU data.

| Column | What it holds |
|---|---|
| user_id | your account id |
| json | sealed (encrypted): your marks, results, attendance and updates |
| updated | when it last changed |

### users
One row per account.

| Column | What it holds |
|---|---|
| id | a random account id, never the SRN |
| srn | not the SRN: a keyed fingerprint of it (crypto.js srnFingerprint), so sign-in can find the account |
| name | sealed (encrypted): your name from PESU |
| branch | your branch, from PESU |
| section | your section, from PESU |
| created | when the account was made |
| last_seen | when you last opened Predctr |
| session_enc | sealed (encrypted): your PESU sign-in (access and refresh tokens, not your password) |
| session_exp | when that sign-in runs out |
| pw_enc | sealed (encrypted): your PESU password and SRN, only if you turned on class charts; empty otherwise |
| share | whether your finished results add to the anonymous pool used for predictions |
| status | is your PESU sign-in working |
| last_check | when Predctr last read PESU for you |
| last_change | when your marks last changed |
| last_error | the last problem reading PESU, if any |
| next_check | when to read PESU for you next |
| reminded | whether you were reminded that your sign-in is ending |
| chart_keys | sealed (encrypted): your ISA scores, used to fetch class charts |
| contributed | which of your results were already added to that pool (course tags, no marks) |
| chart_last | when class charts were last fetched with your saved password |
| tour_seen | whether you finished the tour |
| grp | PESU's id for your class |
| sec | PESU's id for your section |
| sem_no | your semester |
| watch | how often your marks are checked |
| covered | how often your marks are checked |
| watch_fails | how often your marks are checked |
| sync_lock | stops two checks running at once |
| test_ping | when you last sent yourself a test alert |
| rank_at | when your ranks were last worked out |
| rank_sig | what your ranks were last worked out from |
| email | sealed (encrypted): your email, only if you turned on email updates |
| email_at | when that email was confirmed |
| email_nonce | a one-time code while Google confirms your email |
| email_nonce_at | when that code was made |
| nick | sealed (encrypted): your name on Predctr |
| lb_mode | how you show on the Top 10: tag, real name or hidden |
| lb_name | your Top 10 tag (a public nickname) |
| lb_first | sealed (encrypted): the first name you show on the Top 10 |
| lb_key | your tag, simplified, so no two are alike |
| lb_marks | whether your marks show next to a hidden name |
| lb_name_at | when you last changed your tag |
| lb_custom | whether you typed your own tag |
| lb_ok | whether a reported tag was checked and allowed |
| lb_reports | how many students reported your tag |
| lb_reset | whether your tag was reset |
| lb_dept | your department, for unique tags |
| campus | 1 or 2: RR or EC, for campus leaderboards |
| sealed | 1 once this row is encrypted |
| look | sealed (encrypted): the character you designed, if you did: its shape, eyes, colour, hat and sky |
| early | which invite link you came in with, if your year isn't open yet |
| pin | a keyed fingerprint of your Predctr PIN, never the PIN |
| pin_at | when you chose it |
| pin_by | which of your sign-ins chose it (its SHA-256) |

### widget_codes
A one-time code while you link the widget.

| Column | What it holds |
|---|---|
| user_id | your account id |
| code_hash | a keyed fingerprint of the code (never the code itself) |
| expires | when it stops working, 10 minutes after it's made |

### widgets
The attendance widget, if you linked a phone, and your next exams' seats if you have Premium.

| Column | What it holds |
|---|---|
| user_id | your account id |
| id | a random id for the linked phone |
| pubkey | the public half of a key made on that phone (the private half never leaves it); for an iPhone, the hash of a random key kept in its Keychain |
| linked | when a phone was last linked (kept after you unlink it, so trying again on the same day isn't counted as another phone) |
| last_t | the time on its newest request, so an old one can't be sent again |
| links | how many phones you linked in the last 30 days, at most one a day |
| links_from | when those 30 days began |
| read_at | when your attendance was last read for the widget |
| state | sealed (encrypted): your timetable, today's classes and your next exams' seats |
| seals | iPhone only: hashes of the one-time passes its next request may carry, so a copied script stops working |
| app_v | Android only: the version of the widget app on that phone, so Predctr can say when it's old |
| app_auto | Android only: whether that app may update itself, so Predctr can tell you to turn it on |
| day_links | how many times you linked on the day of the last link, so there can be a limit |

### wrapped_views
When you watched Sem Wrapped.

| Column | What it holds |
|---|---|
| user_id | your account id |
| sem | semester |
| first | first view |
| last | last view |
| plays | how many times |
| done | whether you watched to the end |
| skips | how many scenes you skipped |
| skip_at | where you skipped |

## Tables with nothing about any one student

| Table | What it holds |
|---|---|
| admin_days | Daily totals for the owner's dashboard: how many students, active, new. |
| calib | Old prediction data: a Final ISA and the grade it led to, with no student attached. |
| catalog | First-year course lists (course code, name, credits) and how many students have each, so Try it shows PESU's real courses. Nothing about any one student. |
| charts | PESU's own class charts (how many students scored what), shared by everyone in a class. |
| drops | New-marks notices for a whole section, with no student attached. |
| invites | Invite links the owner makes so a few students of other years can try Predctr early: the link's code and name, how many can use it and how many have, and when it ends. Not who used it. |
| pay_heard | Payment alerts from the owner's phone: an amount and a time, kept 30 days. The words and the payer's name are thrown away. |
| payments | Tips the owner records by hand: amount, date and a sealed note. |
| pool | Anonymous counts for predictions: how many students with a Final ISA got each grade. No ids, no times. |
| sec_seen | Which marks a section has already seen, with no student attached. |
| sqlite_sequence | Kept by the database itself. |

**Delete my account** (You → Delete my account) removes your rows from every table in the first list, and your id from the
Study list in `meta`. What stays is in
the second list: anonymous counts that can't be traced back to you.
