# serialctl

`serialctl` 是波特律动串口助手的本机命令行工具。首版使用 Windows 命名管道连接每个用户的本机守护进程，要求 Node.js 22 或更新版本。

## 从仓库直接使用

在仓库根目录运行以下命令。Agent 可以用 `--help` 获取可用命令和参数，用 `--json` 读取结构化结果。

```powershell
pnpm install
node .\packages\serialctl\cli.js --help
node .\packages\serialctl\cli.js ports --json
```

下文示例中的 `serialctl` 也可以换成 `node .\packages\serialctl\cli.js`。

## 全局安装与串口会话

如果希望从任意目录使用 `serialctl`，在仓库根目录打包并安装。

```powershell
npm pack ./packages/serialctl
npm install -g ./bauddance-serialctl-0.1.0.tgz
```

安装后，在任意目录执行 `serialctl session open --port COM5` 即可打开串口。命令会复用已有守护进程，或静默启动它并等到就绪。关闭当前终端后，可以用返回的 `sessionId` 从另一个终端继续读取。默认串口参数为 9600 8N1，无流控。重复打开同一端口并使用相同参数会返回已有会话 ID。

```powershell
serialctl ports --json
$session = (serialctl session open --port COM5 --baud 9600 --json | ConvertFrom-Json).sessionId
serialctl read --session $session --limit 50 --json
serialctl transact --session $session --text 'AT+VERSION?' --eol crlf --match 'OK' --timeout 1500ms --json
serialctl session close --session $session --json
serialctl daemon stop --json
```

示例中的指令、换行和应答模式需要与设备协议一致。用 `serialctl --help` 查看完整参数。文本输入使用 UTF-8，二进制发送和匹配分别使用 `--hex` 与 `--match-hex`。`daemon stop` 需要先关闭活动会话。

## 旁观 Agent 的串口操作

- **网页侧栏。** 在运行 `serialctl` 的 Windows 电脑上，从仓库根目录运行 `pnpm dev --host 127.0.0.1`。打开 [本地串口助手](http://127.0.0.1:11922/)，点顶部工具栏的机器人图标。只读侧栏会显示打开或关闭串口、发送、接收、等待应答、采集及失败状态。后台进程在内存保留最近 250 条串口活动。
- **终端。** 运行 `serialctl session list --json`，按端口找到 Agent 打开的 `sessionId`，再运行 `serialctl follow --session <ID>`，将 `<ID>` 换成实际会话 ID。这样可以订阅同一个串口会话的收发数据。

如果侧栏提示后台版本过旧，等当前任务结束并关闭所有活动会话，再运行 `serialctl daemon stop --json`。下一次通过当前仓库的 CLI 打开串口时会启动新版后台。使用全局命令的用户可以先重新打包并安装。

## 连续接收和采集窗口

- `read` 返回事件、下一读取游标与 `missingEvents`。使用 `--after <cursor>` 从上次读到的位置继续。`wait` 可在指定游标后等待字节条件。`transact` 由本机进程先登记读取起点，再发送并等待应答，匹配可跨多个接收块。
- `capture --session <ID> --duration 10s --out run.ndjson` 保存采集窗口。可用 `--after <cursor>` 带上已经采到的前段数据，或用 `--text` / `--hex` 在窗口开始时发送触发指令。采集文件首行为窗口元数据，之后为有序的收发事件。
- `capture` 加 `--trigger <文本>` 或 `--trigger-hex <字节>` 后，守护进程先布置接收匹配，再执行可选的发送。命中后开始计算 `--duration`，结果包含命中的事件序号。`--after` 可带上布置匹配前的数据。未命中时返回超时，窗口内断线时保存已有事件并标出停止原因。
- `follow --session <ID> --after <cursor>` 持续输出 NDJSON。`event` 行包含事件序号和原始数据，`gap` 行标出被覆盖的事件数以及可续读的游标，断线时输出 `status` 行。可用 `--duration` 限制订阅时长，或用 `--direction rx` 筛选设备上报。
- 每个会话保留最近 4096 个事件。串口输入按到达的字节块记录，较大的块最多每 1024 字节切分。事件包含 Base64 原始字节、序号、墙钟时间与主机单调时间。缓冲覆盖用 `missingEvents` 表示。采集期间掉线时，结果会保留已有事件和断线状态。
- 单次命令用 `--json` 返回一个 JSON 值。`follow` 始终输出 NDJSON。退出码 `0` 表示成功，`2` 表示命令参数错误，`3` 表示等待应答或触发超时，其他运行错误返回 `1`。端口打开失败与后台启动失败使用各自的错误代码。

## 重跑调试流程

把验证过的步骤保存成 JSON 并提交到固件仓库。`run` 在指定的已打开会话中依次执行 `send`、`wait`、`transact` 或 `capture`。启动前会校验全部步骤。`wait` 以匹配到指定字节作为断言，并沿用上一步的游标，能读到发送完成前就抵达的回包。失败时返回步骤编号、游标和已完成步骤的证据，后续步骤停止执行。

```json
{
  "version": 1,
  "steps": [
    { "command": "send", "options": { "text": "AT+VERSION?", "eol": "crlf" } },
    { "command": "wait", "options": { "match": "OK", "timeout": "1500ms" } },
    { "command": "capture", "options": { "duration": "2s", "out": "run.ndjson" } }
  ]
}
```

```powershell
serialctl run --session $session --file workflow.json --json
```

`options` 使用 CLI 长选项名，省略前导 `--`，值用字符串填写。捕获文件的相对路径以运行命令的目录为准，已有文件会保留。每次测试可在新的结果目录运行。重跑期间可用独立的 `follow` 观察同一会话。需要根据设备状态选择下一步时，Agent 可继续分别调用 `wait`、`read` 和 `transact`。
