import { generateUUID } from './uuid'

export const BD_BT26_PRESET_ID = 'bd-bt26'

// 来源：用户提供的 BD-BT26《05 AT 指令手册》，BF-AT-1.1.0。
// 每个查询、开关和执行操作独立一条；可变参数只填入主发送框。
export function createBdBt26QuickInputGroup() {
  const commands = [
    ['通信测试', 'AT'],
    ['查询固件版本', 'AT+VERSION?'],
    ['查询本机 BLE 地址', 'AT+LADDR?'],
    ['查询蓝牙名称', 'AT+NAME?'],
    ['查询串口波特率', 'AT+BAUD?', { description: '返回已保存的波特率，可能与当前 UART 波特率不同。' }],
    ['查询 BLE 状态', 'AT+STATE?', { description: '0：空闲；1：广播中；2：已连接。' }],
    ['查询当前对端', 'AT+PEER?', { description: '需要 BLE 已连接，返回地址类型和对端地址。' }],
    ['查询串口事件提示', 'AT+NOTI?'],
    ['查询当前广播开关', 'AT+ADV?'],
    ['查询自动广播', 'AT+AUTOADV?'],
    ['查询广播间隔', 'AT+ADVI?'],
    ['查询自动透传', 'AT+AUTOTRANS?'],
    ['设置蓝牙名称', 'AT+NAME=', { fillOnly: true, description: '填写 1～28 字节可打印 ASCII，不加引号，不支持中文；保存后重启生效。' }],
    ['设置串口波特率', 'AT+BAUD=', { fillOnly: true, description: '可选 2400、4800、9600、19200、38400、57600、115200。保存后仍用旧波特率重启，再切换串口波特率。' }],
    ['设置广播间隔', 'AT+ADVI=', { fillOnly: true, description: '填写 20～10240 的十进制整数，单位 ms，不加空格或单位；默认 20。' }],
    ['开启串口事件提示', 'AT+NOTI=1'],
    ['关闭串口事件提示', 'AT+NOTI=0'],
    ['开始广播', 'AT+ADV=1', { description: '需要 BLE 未连接；立即开始广播，不修改自动广播配置。' }],
    ['停止广播', 'AT+ADV=0'],
    ['开启自动广播', 'AT+AUTOADV=1', { description: '保存设置，用于后续上电、断开等时机，不立即开始广播。' }],
    ['关闭自动广播', 'AT+AUTOADV=0', { description: '保存设置；停止当前广播需另发 AT+ADV=0。' }],
    ['开启自动透传', 'AT+AUTOTRANS=1', { description: '保存设置，下次 BLE 连接时生效。' }],
    ['关闭自动透传', 'AT+AUTOTRANS=0', { description: '保存设置，下次 BLE 连接后保持 AT 模式。' }],
    ['进入透传模式', 'AT+TRANS', { description: '需要 BLE 已连接；收到完整 OK 后进入透传，业务通信前确认对端已订阅 FFE1。' }],
    ['断开 BLE 连接', 'AT+DISC', { description: '需要 BLE 已连接并处于 AT 模式；收到 OK 表示断开请求已提交。' }],
    ['重启模块', 'AT+RESET', { description: '加载已保存配置并断开 BLE；重启后先用 AT 测试。修改波特率后，重启完成再切换串口波特率。' }],
    ['恢复默认配置', 'AT+DEFAULT', { confirmBeforeSend: true, description: '覆盖 6 项配置并重启：NAME=BD-BT26、BAUD=9600、NOTI=0、AUTOADV=1、ADVI=20、AUTOTRANS=1。BLE 将断开，重启后使用 9600 bps。' }],
  ]
  return {
    id: generateUUID(),
    name: 'BD-BT26',
    presetId: BD_BT26_PRESET_ID,
    items: commands.map(([name, content, options = {}]) => ({
      id: generateUUID(),
      name,
      content,
      isHex: false,
      lineEnding: 'CRLF',
      shortcut: '',
      transport: 'serial',
      description: '',
      fillOnly: false,
      confirmBeforeSend: false,
      ...options,
    })),
  }
}

function uniqueBdBt26Group(groups) {
  const group = createBdBt26QuickInputGroup()
  const names = new Set(groups.map(group => group.name))
  let suffix = 2
  while (names.has(group.name))
    group.name = `BD-BT26 (${suffix++})`
  return group
}

// 安装记录与分组分开保存，删除或清空分组后不反复补回。
export function installQuickInputPresets(config) {
  const installed = config.installedPresets || []
  if (installed.includes(BD_BT26_PRESET_ID))
    return config
  const groups = config.groups.some(group => group.presetId === BD_BT26_PRESET_ID)
    ? config.groups
    : [...config.groups, uniqueBdBt26Group(config.groups)]
  return { ...config, groups, installedPresets: [...installed, BD_BT26_PRESET_ID] }
}

export function restoreBdBt26QuickInputPreset(config, activeGroupId) {
  const target = config.groups.find(group => group.id === activeGroupId && group.presetId === BD_BT26_PRESET_ID)
    || config.groups.find(group => group.presetId === BD_BT26_PRESET_ID)
  const group = target
    ? { ...target, items: createBdBt26QuickInputGroup().items }
    : uniqueBdBt26Group(config.groups)
  return {
    groupId: group.id,
    config: {
      ...config,
      groups: target ? config.groups.map(entry => entry.id === target.id ? group : entry) : [...config.groups, group],
      installedPresets: [...new Set([...(config.installedPresets || []), BD_BT26_PRESET_ID])],
    },
  }
}
