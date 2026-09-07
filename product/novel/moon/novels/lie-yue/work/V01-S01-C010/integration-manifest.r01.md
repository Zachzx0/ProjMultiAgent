---
schema_version: 2
manifest_id: "INT-V01-S01-C010-r01"
chapter_id: "V01-S01-C010"
packet_id: "PKT-V01-S01-C010-v001"
packet_hash: "sha256:dc4f90bba636bb65f741b0089c2370a344e315d1b4227a52fd168ae7c648e1ad"
contract_hash: "sha256:TBD"
integrated_draft: "work/V01-S01-C010/integrated.r01.md"
integrated_hash: "sha256:703d3cb0c578057b31a0ecba053366437326f8afce842b01d18ec512081dfc3d"
source_artifacts:
  environment: {path: "work/V01-S01-C010/environment.r00.md", hash: "sha256:f936e2bc2d065617f65413c8e079246ff2e72c5908ee5fc13858ce395319ecfe"}
  character: {path: "work/V01-S01-C010/character.r00.md", hash: "sha256:2112b9d7a2b021a8bca7b006b08911f9b6965cb8074ce33cb44e412fb9e1cec4"}
  dialogue: {path: "work/V01-S01-C010/dialogue.r00.md", hash: "sha256:144708da497b3fac7e123df77cdf4120ff09eb409ebd5c4a50da9c2d716315f4"}
prose_owners:
  B01: environment
  B02: environment
  B03: chapter_integrator
  B04: environment
  B05: chapter_integrator
  B06: environment
  B07: environment
  B08: environment
status: produced
execution_mode: fallback-director
---

# V01-S01-C010 章节整合清单（r01）

## 返修轮 r01 变更（依据 continuity/V01-S01-C010.r01.md 的 CON-F01..F08）

| Finding | 修复 | 位置 |
| --- | --- | --- |
| F01 | 数据盘内容改“发射参数与最初七天存档”（密封时间悖论消除） | L76 |
| F02 | 补 B06 汇报节拍（向地球汇报+获准延长+优先破译） | L86 |
| F03 | “我托人把一部电台放进……”（director 裁决：教派地球侧成员执行，与 R01-F08 一致） | L50 |
| F04 | 信标时长统一“七年又七个月/七年多” | L82/L92/L112 |
| F05 | 补信标损坏描写（外壳瘪/天线断/碎石砸过） | L82 |
| F06 | 箱壳提示改“钥匙提示在盘里” | L26 |
| F07 | 日志条目升序重排；管线补记移入无日期补记 | L46-62 |
| F08 | “中方科考领队”国籍显性 | L18 |

- W-02 裁决：精确值 2057-09→2065-05=7 年 8 个月，“七年又七个月”取整接受（正文“七年多”可覆盖），不改稿；登记取整口径。
- W-03：牧羊人师徒暗示为 packet 可选项，未兑现不阻塞（登记）。

## 来源层与哈希（同 r00）

| 工种 | 文件 | 输出哈希 | 使用状态 |
| --- | --- | --- | --- |
| character | work/V01-S01-C010/character.r00.md | sha256:2112b9d7… | accepted |
| dialogue | work/V01-S01-C010/dialogue.r00.md | sha256:144708da… | accepted |
| environment | work/V01-S01-C010/environment.r00.md | sha256:f936e2bc… | accepted |

## 候选状态变化（沿用 r00 清单 + continuity r02 细化）

- obj-data 内容=日志数字副本+发射参数+最初七天存档+密钥片段+余烬文件（原“八年完整存档”作废）。
- obj-beacon 损坏状态=外壳瘪、天线断两截、疑遭碎石砸击，仍在发射（周期 7 分 13 秒）。
- 伏笔：HK-010 paid；HK-011 intentionally_open；MY-005/MY-002 resolved；BL-002 terminal；EP-03 landed。

## 丢弃、变形与冲突

- 无丢弃；变更见上表。
- 未解决冲突：无。
- 下一动作：review_editor（continuity 链 r01 revise→r02 pass 已闭合）
