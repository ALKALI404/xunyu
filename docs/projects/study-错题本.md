# study · 错题本

> 由 `scripts\mistakes-sync.mjs` 从 `state\mistakes.jsonl` 自动生成——**人手改会被下一轮覆盖**（要改就改 jsonl，别改这里）。
> 未解决的排最前；**⚠ 未解决** 是还没通过验收的返工。
> 生成时间：2026-11-12T18:37:30+08:00

<!-- mistakes:begin -->

## ⚠ 未解决（2）

| 时间 | 票号 | 第几次 | 原因（打回原话） | 证据 | 怎么改 | 状态 |
|---|---|---|---|---|---|---|
| 2026-11-12T18:37:30+08:00 | ST-154 | 1 | 只做了一半：/analysis/home 已按用户（owner 7 个、xucaijun 2 个、未引导 probe2 = 0 个 + needsOnboarding:true，都对），但 /shelf 仍然返回全部 7 个学科（probe2 也能看到 7 个）—— 票面第 3 行明确要求 /shelf 一起按人。请把 /shelf 的学科分组也走同一份用户学科清单（书籍数据仍共享，只是分组按人）。 | records/交付/04-20261112-ST-154.md | — | ⚠ 未解决 |
| 2026-11-12T18:35:34+08:00 | ST-153 | 1 | 生成永远 409 no-material，即使用有料的账号：用 owner(jianxun404，数据\jianxun404\错题\logic-intro.jsonl 18 条、笔记\logic-intro\1.md 12 条摘录) 调 POST /cards/generate {bookId:logic-intro,chapter:1,sources:[wrong,note]} 仍返回 409「这本书还没有错题/笔记」。怀疑两点：① userScope.enterRequest(req) 没在 /cards/* 这条分支之前执行，currentUserDir() 落到空目录；② chapter 过滤时错题条目 chapter 为 null（老数据没章节），Number(null)!=1 全被滤掉，而笔记侧 noteCardsFromMd 也没匹配到摘录格式。请用 owner 账号复现，打… | records/交付/04-20261112-ST-153.md | — | ⚠ 未解决 |

## ✅ 已解决（3）

| 时间 | 票号 | 第几次 | 原因（打回原话） | 证据 | 怎么改 | 状态 |
|---|---|---|---|---|---|---|
| 2026-11-09T00:49:42+08:00 | ST-147 | 1 | FSRS 只读没写：/review/due 实测 source=wrong-nextDue（回退路径），复习/cards.jsonl 0 字节，判分路径完全不碰 cards —— 第三轮决定 C 要求每题维护 FSRS card，现在没有任何地方建卡/更新卡，FSRS 永远空转。补：① 答题判分后 upsert 该题 FSRS card（createEmptyCard + review，参数默认）写 复习/cards.jsonl ② /review/due 回执里区分 source=fsrs/wrong-nextDue 并说明 ③ 补一条真机证据：答一题→cards.jsonl 多一行→/review/due 的 source 变 fsrs。 | records/交付/04-20261109-ST-147.md | — | ✅ 已解决 |
| 2026-11-09T00:43:49+08:00 | ST-144 | 1 | 缺第三轮决定1B后半：答对但犹豫>30秒也要进本。applyToWrongBook 现在只有 shouldEnter = verdict!=='pass' \|\| usedHint，没有 elapsedMs/slow 判定，条目也没有 reason 字段。补：① 判分接口收 elapsedMs ② >30000ms 且 verdict=pass 也入本并标 reason=slow ③ stats 把 wrong/slow 分开计数。 | records/交付/04-20261109-ST-144.md | — | ✅ 已解决 |
| 2026-11-06T18:03:50+08:00 | ST-100 | 1 | 打回（other）：①笔记 12 条摘录（p13–p55 带小节号）、感想 336 字、没搞懂 3 条，过；③摘要 217 字+5 标签，过；④导图 6 节每节≤6，过。②Q1/Q2 可以，但 Q3 费曼题答案用了禁术语——『所以最后 | records\交付\06-20261106-ST-100.md | 重写 Q3 答案，去掉『结论/前提』等禁术语；其余三样不重做。 | ✅ 已解决 |

<!-- mistakes:end -->
