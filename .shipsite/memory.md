# Site memory

<!-- site-memory/1 -->

What this site's agents (the engineer, its repairs, the designer and the maker) decided and learned, so a mistake fixed once stays fixed.
Every build, repair and design run reads it first. It is your file: edit, add or delete any line, and add sections of your own.
One line per entry: `- date · what — why: reason (from where)`.
An owner decision that relays your words reads `- date · intent — owner's words: "…" — examples, not rules: … — why: …`: your words kept verbatim, the intent in one sentence, and what you named only as an example.

## Owner decisions
- 2026-12-10 · 2026-12-10 Alexander 选 B：产品方案 v9 不再改动、不再重跑「产品方案」步骤。7 条逐项确认已核对并全部在线上成立：①定价锚点只用 FreeConvert $9.99–29.99/月、Clideo $9/月、VEED $12/月，Pro $9/月、$90/年，不拿 Kapwing 套件价对标（/pricing/ 已上线）；②平台预设 Discord 20MB、邮件 25MB、微信 25MB、WhatsApp 16 — owner's words: "选 B：不动产品方案 v9，不重跑「产品方案」这一步；把 7 条逐项确认记到站点备注里；这轮先把站做完——「做网站」继续往下推，质检 3 项未通过继续修。" — why: 站长改选 B：v9 文档不动，7 条确认改为记入站点备注；核对结果全部 live，后续轮次以本条为权威口径。 (from dijiang:turn_9d5173367b124dc2abe2)
- 2026-12-07 · Alexander 定版修正（以此为准，覆盖产品方案/定价方案 v1）：① Pro 定价 $9/月、$90/年，锚点只用同任务纯压缩工具 FreeConvert $9.99–29.99/月、Clideo $9/月、VEED $12/月，不再用 123apps $6/$48、不拿 Kapwing $16 套件价对标；② 平台上限定版 Discord 20MB、邮件 25MB、微信 25MB、WhatsApp 16MB，首屏含微信 25MB — owner's words: "①定价改为 Pro $9/月、$90/年，对标 FreeConvert $9.99–29.99/月、Clideo $9/月、VEED $12/月，不拿 Kapwing 套件价对标；②平台上限定版为 Discord 20MB、邮件/微信 25MB、WhatsApp 16MB，并补微信 25MB 预设；③明确避开 GPL 组件（如 libx264）；④补与 videotoaudio.site 的分工与互链；⑤补 mp4 compressor 专页" — why: 所有者逐项核对 v1 文档后定版，5 条修正是产品与定价方案的权威输入 (from dijiang:turn_4ac3c3ae0a0a4201b1c0)

## Never do
_(none yet)_

## Product decisions
- 2026-12-09 · 首页首屏结构定版：深板岩仪器卡内用一层「stage」，结果舱在跑完后占掉输入区原来的位置（不是掉到卡片底部），所以下载按钮始终在首屏内；未放入文件前不出现任何数字；手机顺序为 标题 → 工具卡 → 导语 → 首页链接，表格在手机上按行改成带标签的卡片。 — why: 2026-12-08 首屏渲染实测：结果舱原本落在 904px（折叠线以下）、下载按钮到 1499px；到站态预先摆着下载按钮；390px 下"选文件"落在 695px；页面在 390px 横向溢出 455px、表格被压成 58px。改法全部写进 visual_recipe.css 与 design_system.variant_defaults。 (from run_f69b552a-9f1-design)
- 2026-12-08 · The home page platform presets read Discord 20 MB, WhatsApp Status 16 MB, email 25 MB, WeChat 25 MB, matching the owner's final preset numbers (the copy-freeze wording that said Discord 8 MB and no WeChat row was correct — why: Owner decision 2026-12-07/08 fixed Discord 20MB, 邮件 25MB, 微信 25MB, WhatsApp 16MB; the earlier open issue about the mismatch is now settled in the site copy. (from run_45945d4a-447)
- 2026-12-08 · 首页首屏结构固定为：两行标题 + 一句话 + 右栏 132px 窄带照片 + 紧接一张深板岩仪器卡；结果时刻整段 setup 收起，结果舱顶到卡片顶部。 — why: render 1 实测：标题、导语、照片占掉上半屏，仪器卡从桌面 479px 才开始，手机第一个动作落在 654px（低于手机中线 422px）；收紧后工具才成为首屏主角。 (from run_f91ebb8b-942-design)
- 2026-12-08 · 定价最终定版：档位只有 Free $0 与 Pro $9/月、$90/年（删除 Studio $24/$240、Fast-Lane Pack、首月 $4.50 优惠）；竞品锚点只用 FreeConvert $9.99–29.99/月、Clideo $9/月、VEED $12/月，不得出现 Kapwing 套件价与 123apps $6/$48。首屏平台预设写死 Discord 20MB、邮件 25MB、微信 25MB、WhatsApp  — why: Alexander 已拍板的最终定版要求，后续任何产品方案、文案、设计、构建与定价修改都必须按此执行，不得自行改小或 skip。 (from dijiang:turn_7bf47faadcff4947b8c0)
- 2026-12-07 · 本站定价与页面定版：Free $0，Pro 月付 $9/月、Pro 年付 $90/年；对标只用同任务纯压缩工具 FreeConvert $9.99–29.99/月、Clideo $9/月、VEED $12/月，不用 123apps $6/$48、不用 Kapwing 套件价。平台上限定版 Discord 20MB、邮件 25MB、微信 25MB、WhatsApp 16MB，首屏放这四个预设按钮与压缩前体积预估。技术避开 GPL（排除 l — why: 站长（Alexander）定版，明确覆盖此前产品方案/定价方案 v1；冲突时以本条与本次重做的方案为准 (from dijiang:turn_c53f6f98e4ef41859bd0)
- 2026-12-07 · 本站定位为媒体工具矩阵：Video Compressor + Voice Recorder（/voice-recorder）。Recorder 全部进 Free 档引流（录音、裁剪、导出 MP3/WAV/WebM、浏览器内转写均免费、免注册、录音不出设备），Pro 仍为 $9/月、$90/年，锚点为纯压缩工具价格（FreeConvert $9.99–29.99/月、Clideo $9/月、VEED $12/月）。Voice Record — why: 站长 2026-12-07 定板的矩阵决策，与此前定版的 5 条修正共同作为最终口径，冲突时以它们为准 (from dijiang:turn_abd8c64d6dc14ef09805)
- 2026-12-07 · Voice Recorder 以本站工具矩阵的第二款工具并入：核心录音（录、剪、导出 MP3/WAV/WebM、浏览器内转写）全部免费、免注册、音频不出设备，归 Free 档引流；Pro 档仍是本站定价方案 Pro $9/月、$90/年，不把纯录音本身当订阅卖点，也不做账号、云存储与分享功能。 — why: 站长 2026-12-07 定版：独立 Voice Recorder 项目（prj_ffdc81f0-b70）里「录音免费、转写按订阅收费 $9.99–$17/月」与产品方案 v1「不设订阅档、转写也免费」的冲突，以矩阵决策为准；冲突时以本次决策和之前定版的 5 条修正为准。 (from dijiang:turn_f5bf135688c44e7d927e)

## Open issues
- 2026-12-10 · QA keeps finding: route-1:jtbd-e2e-failed:compress-to-target:compress-to-target:sample:clip-to-one-megabyte:acceptance_failed:compress-to-target:clip-to-one-megabyte: assert-text "[data-tool-output]": nothing on the page — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 3×] (from run_263398e1-6cc-infra-qa)
- 2026-12-09 · 平台预设数字存在跨输入不一致：站长 2026-12-07 定版为 Discord 20MB、邮件 25MB、微信 25MB、WhatsApp 16MB，但冻结文案（copy/pages/home.html 写 Discord/email/WhatsApp/X）与 PRD 工具承诺（Discord 25MB、X 15MB）仍是旧数字；设计按冻结文案与 PRD 逐字承诺执行，下一轮不要单方面改预设，须先由站长裁定统一。 — why: video-compressor 设计 run 2026-12-09 复核时发现；改任何一边都会违反 verbatim jtbd 或冻结文案，属文案/产品阶段待裁定的冲突（memory 2026-12-08 称已在文案中 settle，但本轮读到的冻结文案仍写 X）。 (from run_b61e7ed9-fd0-design)
- 2026-12-09 · QA keeps finding: product-readiness: the tool route / buries its tool surface: it starts at 1194px of a 1440x900 screen, below the first screen (it has to start by 852px); tighten what stands above it (spacing, the pictu — why: it blocked 2 QA rounds; fix its cause, and check an earlier fix did not bring it back [seen 2×] (from run_7bebd2a3-a74-infra-qa)
- 2026-12-08 · 写文案步骤被定价合同检查卡住：平台检查要求定价页渲染合同里的全部六个套餐，而 owner 定版只剩 Free 与 Pro（Pro $9/月、$90/年，删 Studio 与 Fast-Lane Pack），冲突导致写不出能通过检查的如实文案。解卡唯一路径是 owner 在 Studio 确认定价变更卡（删 studio、studio-annual、fast-lane-pack，重做 pro 与 pro-annual，价格维持 $9/$9 — why: 同一卡住原因今天已重复多次；在 owner 确认定价卡之前重跑写文案会再次卡住，也不能用改文案的方式绕过定价合同变更。 (from dijiang:turn_559c29edb0df408faff1)
- 2026-12-08 · 文案步骤卡在定价检查上：平台要求定价页渲染已批准合同里的每个套餐，而合同里还有负责人已决定删除的 Studio 与 Fast-Lane Pack；照负责人最新决定只写 Free 与 Pro $9/月、$90/年又过不了检查。只有负责人在 Studio 确认定价变更卡（只留 Free 与 Pro）后，该步骤才能重跑。 — why: 平台检查与负责人最新定版冲突时该步骤停下；重跑前必须先把合同改成两档，否则会重复卡在同一处。 (from dijiang:turn_bde7f4b17ffa4acba5e7)
- 2026-12-08 · 定价合同变更卡（删除 Studio 与 Fast-Lane Pack、Pro 改为 $9/月与 $90/年）仍等 owner 在 Studio 点确认；未确认前 /pricing/ 的文案校验会要求出现 Studio 与 Fast-Lane Pack，导致文案冻结反复被挡。 — why: Alexander 定版只保留 Free $0 与 Pro $9/月、$90/年，但已批准的定价合同里还有旧档位；合同不变，定价页就无法如实写成只有两档。 (from dijiang:turn_94033113e7d24842adbc)
- 2026-12-08 · The pricing page copy must follow .shipsite/plan/pricing.md (Free $0; Pro $9/mo with first month $4.50; Pro $90/yr; Studio $24/mo; Studio $240/yr; Fast-Lane Pack $4 once), because QA's pricing_off_contract check reads th — why: Owner decision (2026-12-08, Alexander) says only Free $0 and Pro $9/$90, but the frozen pricing contract the check enforces still lists Studio and Fast-Lane; the two cannot both hold on the pricing page. (from run_45945d4a-447)
- 2026-12-08 · 平台预设数字按冻结文案做（邮件 25 MB、Discord 8 MB 或 25 MB、WhatsApp Status 16 MB），与站长记忆里的「Discord 20MB、微信 25MB」不一致，待站长确认。 — why: 站长 2026-12-07 定版的预设与本次冻结文案口径不同；设计阶段无法替站长改事实，已在文档里写明并请站长复核。 (from run_f91ebb8b-942-design)
- 2026-12-08 · 构建与工程实现时，/voice-recorder/ 的浏览器本地录音必须使用 MediaRecorder API（方案 v4 只写了功能描述，未点名该 API），要回放、下载、显示时长与波形、录音不上传服务器、免注册、归 Free 档；对应 owner 请求 orq_rj3x1gy1ng。 — why: owner 明确要求「浏览器本地录音（MediaRecorder）」，方案 v4 未出现该 API 名，落地时需在工程实现中显式采用。 (from dijiang:turn_a7a4a9c8b76547de9d09)

## Lessons
- 2026-12-09 · 深板岩卡上的深青主按钮无边框时填充对卡面只有约 1.7:1，过不了 WCAG 1.4.11 的 3:1 控件边对比；给主按钮加 2px 品牌黄边（#F2C230 对卡面约 8.7:1）即合规且成为标签母题。 — why: render 1 实测 controls:contrast 报 button edge 1.7:1、hover 降到 1.3:1；黄边同时保住 hover 加深不 paler 的回答规则（video-compressor 首页，2026-12-09）。 (from run_b61e7ed9-fd0-design)
- 2026-12-09 · render_draft 拒绝时（design_comp_missing）多半是 html 参数里少了结尾的 ``` 与 </html>；它会把文档存成不带围栏结尾的版本，改用 edits 的 SEARCH/REPLACE 补上 "```\n</html>" 即可渲染。 — why: 本站连续三次以 design_comp_missing 失败，read_draft 读回的草稿结尾停在 </body>，补围栏后一次渲染成功。 (from run_f69b552a-9f1-design)
- 2026-12-08 · 首屏照片的图库检索词用 "hand holding smartphone recording video"（不是 "hands filming video with smartphone"，后者在 Pexels 取到一台相机）。 — why: render 1 的首屏照片是一台放在桌上的相机，不属于访客拍片的时刻，属于通用道具填充。 (from run_f91ebb8b-942-design)
- 2026-12-08 · 工具的每个时刻（arrival / ready / working / result / error）必须由 html[data-state] 的 CSS 决定显隐，按钮的三种文案用三个 span 切换并同步 aria-disabled，不要靠 JS 改写按钮文字。 — why: render 1 里文件卡的行内 display:none 覆盖了状态 CSS，ready/working/result 三个时刻全部渲染为空，校验只看到一句 muted 的 "Choose a video first"。 (from run_f91ebb8b-942-design)
