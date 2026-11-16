<script setup>
import { useLocalStorage } from '@vueuse/core'
import { ArrowDownToLine, Copy, Download, GripVertical, Keyboard, MoreHorizontal, PanelRightClose, Pencil, Plus, RotateCcw, Send, Trash2, Upload } from 'lucide-vue-next'
import { computed, inject, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import draggable from 'vuedraggable'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useLayout } from '@/composables/useLayout'
import { useSendStore } from '@/store/useSendStore'
import { useSettingStore } from '@/store/useSettingStore'
import {
  createQuickInputConfig,
  isQuickInputEditingTarget,
  isReservedQuickInputShortcut,
  normalizeQuickInputConfig,
  QUICK_INPUT_LINE_ENDINGS,
  QUICK_INPUT_STORAGE_KEY,
  quickInputContentError,
  quickInputShortcutFromEvent,
} from '@/utils/quickInputConfig'
import { BD_BT26_PRESET_ID, installQuickInputPresets, restoreBdBt26QuickInputPreset } from '@/utils/quickInputPresets'
import { generateUUID } from '@/utils/uuid'

const { sendQuickInput, fillQuickInput, isQuickSending, isSending, isFileSending, isAutoSending } = useSendStore()
const { deviceType } = useSettingStore()
const { showSendPanel, showQuickInputPanel } = useLayout()
const serial = inject('serial')
const ble = inject('ble')
const connected = computed(() => deviceType.value === 'ble' ? ble.connected.value : serial.connected.value)
const busy = computed(() => isQuickSending.value || isSending.value || isFileSending.value || isAutoSending.value)

function initialConfig() {
  let raw
  try {
    raw = localStorage.getItem(QUICK_INPUT_STORAGE_KEY) ?? localStorage.getItem('quickInputs')
    return raw === null ? createQuickInputConfig() : normalizeQuickInputConfig(JSON.parse(raw))
  }
  catch {
    if (raw !== undefined && raw !== null)
      localStorage.setItem(`${QUICK_INPUT_STORAGE_KEY}:backup`, raw)
    toast.error('快捷输入配置读取失败，原始数据已保留，请从备份重新导入')
    return createQuickInputConfig()
  }
}

const config = useLocalStorage(QUICK_INPUT_STORAGE_KEY, initialConfig(), { listenToStorageChanges: false })
try {
  config.value = installQuickInputPresets(normalizeQuickInputConfig(config.value))
}
catch {
  // 保留损坏配置，避免恢复默认时覆盖用户唯一的数据副本。
  localStorage.setItem(`${QUICK_INPUT_STORAGE_KEY}:backup`, JSON.stringify(config.value))
  config.value = initialConfig()
}
const activeGroupId = useLocalStorage('quickInputs:activeGroup', '', { listenToStorageChanges: false })
const activeGroup = computed(() => config.value.groups.find(group => group.id === activeGroupId.value) || config.value.groups[0])
const hasBdBt26Group = computed(() => config.value.groups.some(group => group.presetId === BD_BT26_PRESET_ID))
watch(() => config.value.groups.map(group => group.id), () => {
  if (!config.value.groups.some(group => group.id === activeGroupId.value))
    activeGroupId.value = config.value.groups[0].id
}, { immediate: true })

const editorOpen = ref(false)
const draft = ref({})
const editingId = ref(null)
const editingGroupId = ref(null)
const formError = ref('')
const groupDialogOpen = ref(false)
const groupName = ref('')
const groupError = ref('')
const renamingGroupId = ref(null)
const confirmation = ref(null)
const confirmationOpen = computed({ get: () => !!confirmation.value, set: value => !value && (confirmation.value = null) })
const sendingId = ref(null)
const lastSentId = ref(null)
const fileInput = ref(null)

function transportUnavailable(item) {
  return item.transport === 'serial' && deviceType.value !== 'serial'
}

function sendDisabledReason(item) {
  if (transportUnavailable(item))
    return '此命令仅支持 UART 串口，请先切换到串口通道'
  if (!connected.value)
    return '请先连接设备'
  if (busy.value)
    return '其他发送正在进行'
  return ''
}

function editItem(item = null) {
  editingId.value = item?.id ?? null
  editingGroupId.value = activeGroup.value.id
  const isBdBt26 = activeGroup.value.presetId === BD_BT26_PRESET_ID
  draft.value = item
    ? { ...item }
    : {
        name: '',
        content: '',
        isHex: false,
        lineEnding: isBdBt26 ? 'CRLF' : 'inherit',
        shortcut: '',
        description: '',
        transport: isBdBt26 ? 'serial' : 'current',
        fillOnly: false,
        confirmBeforeSend: false,
      }
  formError.value = ''
  editorOpen.value = true
}

function shortcutConflict(shortcut) {
  if (!shortcut)
    return ''
  for (const group of config.value.groups) {
    const item = group.items.find(item => item.id !== editingId.value && item.shortcut === shortcut)
    if (item)
      return `快捷键已被“${group.name} / ${item.name || item.content}”使用`
  }
  return ''
}

function recordShortcut(event) {
  if (['Tab', 'Escape'].includes(event.key))
    return
  event.preventDefault()
  event.stopPropagation()
  if (event.repeat || event.isComposing || event.keyCode === 229)
    return
  if (['Backspace', 'Delete'].includes(event.key)) {
    draft.value.shortcut = ''
    formError.value = ''
    return
  }
  const shortcut = quickInputShortcutFromEvent(event)
  if (!shortcut)
    return
  if (isReservedQuickInputShortcut(shortcut)) {
    formError.value = '这个按键由浏览器、系统或现有功能使用，请换一个组合'
    return
  }
  draft.value.shortcut = shortcut
  formError.value = shortcutConflict(shortcut)
}

function saveItem() {
  formError.value = quickInputContentError(draft.value) || (!draft.value.fillOnly && shortcutConflict(draft.value.shortcut))
  if (formError.value)
    return
  const group = config.value.groups.find(group => group.id === editingGroupId.value)
  if (!group)
    return
  const item = { ...draft.value, name: draft.value.name.trim(), id: editingId.value ?? generateUUID() }
  if (item.fillOnly)
    item.shortcut = ''
  if (item.isHex)
    item.content = item.content.replace(/\s/g, '').toUpperCase().match(/.{2}/g).join(' ')
  const index = group.items.findIndex(entry => entry.id === editingId.value)
  if (index < 0)
    group.items.push(item)
  else
    group.items[index] = item
  editorOpen.value = false
}

async function sendItem(item) {
  if (item.fillOnly) {
    await fillItem(item)
    return
  }
  if (transportUnavailable(item)) {
    toast.info(sendDisabledReason(item))
    return
  }
  if (!connected.value || busy.value || !item.content)
    return
  const snapshot = { ...item }
  if (item.confirmBeforeSend) {
    confirmation.value = {
      title: '发送命令',
      description: `${item.description || `将发送“${item.name || item.content}”命令。`}是否继续？`,
      action: () => performSend(snapshot),
    }
    return
  }
  await performSend(snapshot)
}

async function performSend(item) {
  const reason = sendDisabledReason(item)
  if (reason) {
    toast.info(reason)
    return
  }
  sendingId.value = item.id
  try {
    await sendQuickInput({ ...item })
    lastSentId.value = item.id
  }
  catch (error) {
    toast.error(error?.message || '发送失败')
  }
  finally {
    sendingId.value = null
  }
}

async function fillItem(item) {
  if (transportUnavailable(item)) {
    toast.info(sendDisabledReason(item))
    return
  }
  try {
    await fillQuickInput({ ...item })
    showSendPanel.value = true
    await nextTick()
    const input = document.getElementById('send-panel-input')
    input?.focus()
    input?.setSelectionRange(input.value.length, input.value.length)
    toast.success(item.fillOnly ? '已填入发送框，请在末尾补充参数后发送' : '已填入发送框，可修改后发送')
  }
  catch (error) {
    toast.error(error?.message || '填入失败')
  }
}

function duplicateItem(item) {
  const copy = { ...item, id: generateUUID(), name: item.name ? `${item.name} 副本` : '', shortcut: '' }
  const index = activeGroup.value.items.findIndex(entry => entry.id === item.id)
  activeGroup.value.items.splice(index + 1, 0, copy)
}

function moveItem(item, target) {
  const source = activeGroup.value
  source.items = source.items.filter(entry => entry.id !== item.id)
  target.items.push(item)
  toast.success(`已移动到“${target.name}”`)
}

function deleteItem(item) {
  const group = activeGroup.value
  const index = group.items.findIndex(entry => entry.id === item.id)
  group.items.splice(index, 1)
  toast('已删除命令', {
    action: {
      label: '撤销',
      onClick: () => {
        if (config.value.groups.includes(group) && !group.items.some(entry => entry.id === item.id))
          group.items.splice(index, 0, item)
      },
    },
  })
}

function openGroupDialog(rename = false) {
  renamingGroupId.value = rename ? activeGroup.value.id : null
  groupName.value = rename ? activeGroup.value.name : ''
  groupError.value = ''
  groupDialogOpen.value = true
}

function saveGroup() {
  const name = groupName.value.trim()
  if (!name) {
    groupError.value = '请输入分组名称'
    return
  }
  if (config.value.groups.some(group => group.id !== renamingGroupId.value && group.name === name)) {
    groupError.value = '已经有同名分组，请换一个名称'
    return
  }
  if (renamingGroupId.value) {
    config.value.groups.find(group => group.id === renamingGroupId.value).name = name
  }
  else {
    const group = { id: generateUUID(), name, items: [] }
    config.value.groups.push(group)
    activeGroupId.value = group.id
  }
  groupDialogOpen.value = false
}

function reorderGroup(direction) {
  const index = config.value.groups.findIndex(group => group.id === activeGroupId.value)
  const target = index + direction
  if (target >= 0 && target < config.value.groups.length) {
    const [group] = config.value.groups.splice(index, 1)
    config.value.groups.splice(target, 0, group)
  }
}

function confirmGroupAction(removeGroup = false) {
  const group = activeGroup.value
  confirmation.value = {
    title: removeGroup ? '删除分组' : '清空当前分组',
    description: `${removeGroup ? `确定删除“${group.name}”及其中的 ${group.items.length} 条命令吗？` : `确定清空“${group.name}”中的 ${group.items.length} 条命令吗？`}此操作无法撤销。`,
    action: () => {
      if (removeGroup)
        config.value.groups = config.value.groups.filter(entry => entry.id !== group.id)
      else
        group.items = []
    },
  }
}

function confirmRestoreBdBt26() {
  const target = config.value.groups.find(group => group.id === activeGroupId.value && group.presetId === BD_BT26_PRESET_ID)
    || config.value.groups.find(group => group.presetId === BD_BT26_PRESET_ID)
  confirmation.value = {
    title: '恢复 BD-BT26 预置命令',
    description: target
      ? `将覆盖“${target.name}”中的命令和快捷键，恢复手册中的 27 条预置命令。其他分组保持不变。此操作无法撤销。`
      : '将重新添加含有 27 条命令的 BD-BT26 分组，现有分组保持不变。',
    action: () => {
      const restored = restoreBdBt26QuickInputPreset(config.value, activeGroupId.value)
      config.value = restored.config
      activeGroupId.value = restored.groupId
    },
  }
}

function runConfirmation() {
  confirmation.value?.action()
  confirmation.value = null
}

function exportConfig(currentOnly = false) {
  const groups = currentOnly ? [activeGroup.value] : config.value.groups
  const installedPresets = currentOnly ? [...new Set(groups.map(group => group.presetId).filter(Boolean))] : config.value.installedPresets
  const blob = new Blob([JSON.stringify({ version: 2, groups, installedPresets }, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = `quick-inputs-${new Date().toISOString().slice(0, 10)}.json`
  anchor.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

async function importConfig(event) {
  const file = event.target.files?.[0]
  if (!file)
    return
  try {
    const text = await new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result)
      reader.onerror = () => reject(new Error('无法读取文件'))
      reader.readAsText(file)
    })
    const imported = normalizeQuickInputConfig(JSON.parse(text))
    const shortcutCount = imported.groups.flatMap(group => group.items).filter(item => item.shortcut).length
    const names = new Set(config.value.groups.map(group => group.name))
    for (const group of imported.groups) {
      const base = group.name
      let suffix = 2
      while (names.has(group.name))
        group.name = `${base} (${suffix++})`
      names.add(group.name)
    }
    const previousCount = config.value.groups.length
    const next = normalizeQuickInputConfig({ ...config.value, groups: [...config.value.groups, ...imported.groups] })
    config.value = next
    activeGroupId.value = next.groups[previousCount].id
    const remaining = next.groups.slice(previousCount).flatMap(group => group.items).filter(item => item.shortcut).length
    toast.success(`已导入 ${imported.groups.length} 个分组，原有命令已保留`)
    if (remaining < shortcutCount)
      toast.info('冲突的导入快捷键已清除，请重新绑定')
  }
  catch (error) {
    toast.error(`导入失败：${error.message}`)
  }
  finally {
    event.target.value = ''
  }
}

function handleShortcut(event) {
  if (event.defaultPrevented || event.repeat || event.isComposing || event.keyCode === 229
    || document.visibilityState === 'hidden' || !document.hasFocus()
    || isQuickInputEditingTarget(event.target)
    || document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')) {
    return
  }
  const shortcut = quickInputShortcutFromEvent(event)
  if (!shortcut || isReservedQuickInputShortcut(shortcut))
    return
  for (const group of config.value.groups) {
    const item = group.items.find(item => item.shortcut === shortcut)
    if (item) {
      event.preventDefault()
      event.stopImmediatePropagation()
      if (!connected.value)
        toast.info('请先连接设备')
      else if (busy.value)
        toast.info('其他发送正在进行，请稍后再试')
      else
        sendItem(item)
      return
    }
  }
}

onMounted(() => window.addEventListener('keydown', handleShortcut, true))
onUnmounted(() => window.removeEventListener('keydown', handleShortcut, true))
</script>

<template>
  <section class="flex h-full min-h-0 min-w-0 flex-col" aria-label="快捷输入面板">
    <header class="flex h-14 shrink-0 items-center justify-between gap-2 px-4">
      <h3 class="text-sm font-semibold tracking-tight">
        快捷输入
      </h3>
      <div class="flex items-center gap-1">
        <DropdownMenu>
          <DropdownMenuTrigger as-child>
            <Button variant="ghost" size="icon" class="size-8" aria-label="面板菜单">
              <MoreHorizontal class="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>当前分组</DropdownMenuLabel>
            <DropdownMenuItem @select="openGroupDialog(true)">
              <Pencil /> 重命名分组
            </DropdownMenuItem>
            <DropdownMenuItem :disabled="activeGroupId === config.groups[0].id" @select="reorderGroup(-1)">
              向前移动分组
            </DropdownMenuItem>
            <DropdownMenuItem :disabled="activeGroupId === config.groups.at(-1).id" @select="reorderGroup(1)">
              向后移动分组
            </DropdownMenuItem>
            <DropdownMenuItem @select="exportConfig(true)">
              <Upload /> 导出当前分组
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem @select="fileInput.click()">
              <Download /> 导入分组…
            </DropdownMenuItem>
            <DropdownMenuItem @select="exportConfig()">
              <Upload /> 导出全部分组
            </DropdownMenuItem>
            <DropdownMenuItem v-if="!hasBdBt26Group" @select="confirmRestoreBdBt26">
              <RotateCcw /> 恢复 BD-BT26 标签组
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem class="text-destructive" :disabled="!activeGroup.items.length" @select="confirmGroupAction()">
              <Trash2 /> 清空当前分组…
            </DropdownMenuItem>
            <DropdownMenuItem class="text-destructive" :disabled="config.groups.length === 1" @select="confirmGroupAction(true)">
              <Trash2 /> 删除当前分组…
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="ghost" size="icon" class="size-8" aria-label="收起快捷输入面板" title="收起快捷输入面板" @click="showQuickInputPanel = false">
          <PanelRightClose class="size-4" />
        </Button>
      </div>
      <input ref="fileInput" class="hidden" type="file" accept=".json,application/json" aria-label="导入快捷输入配置" @change="importConfig">
    </header>

    <Tabs v-model="activeGroupId" unmount-on-hide class="min-h-0 flex-1 gap-0">
      <div class="flex shrink-0 items-center gap-1 border-b px-3">
        <div class="min-w-0 flex-1 overflow-x-auto">
          <TabsList class="h-10 justify-start gap-1 rounded-none bg-transparent p-0" aria-label="快捷输入分组">
            <TabsTrigger v-for="group in config.groups" :key="group.id" :value="group.id" class="max-w-40 shrink-0 gap-1.5 rounded-none border-0 border-b-2 border-transparent px-2.5 shadow-none data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:shadow-none" :title="group.name">
              <span class="truncate">{{ group.name }}</span>
              <span class="text-[10px] text-muted-foreground">{{ group.items.length }}</span>
            </TabsTrigger>
          </TabsList>
        </div>
        <Button variant="ghost" size="icon" class="size-7 shrink-0" aria-label="新增分组" title="新增分组" @click="openGroupDialog()">
          <Plus class="size-3.5" />
        </Button>
      </div>
      <TabsContent v-for="group in config.groups" :key="group.id" :value="group.id" class="min-h-0 overflow-y-auto p-2 data-[state=inactive]:hidden">
        <draggable v-model="group.items" item-key="id" handle=".command-drag-handle" ghost-class="opacity-40" :animation="150" class="space-y-2" :aria-label="`${group.name}命令列表`">
          <template #item="{ element: item }">
            <article class="group relative min-w-0 rounded-lg border border-border/60 bg-background/30 px-3 py-2 transition-colors hover:border-border hover:bg-background/70 focus-within:border-border" :data-command-id="item.id">
              <span class="command-drag-handle absolute top-1/2 left-0 z-10 flex h-5 w-3 -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none items-center justify-center rounded-[3px] border border-border bg-muted text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 active:cursor-grabbing" title="拖动排序" aria-hidden="true">
                <GripVertical class="size-2.5 shrink-0" />
              </span>
              <div class="min-w-0 space-y-1">
                <div v-if="item.name || item.shortcut" class="flex min-w-0 items-center justify-between gap-3">
                  <button v-if="item.name" class="min-w-0 flex-1 cursor-pointer truncate rounded-sm text-left text-base font-medium leading-6 outline-none focus-visible:ring-2 focus-visible:ring-ring" :aria-label="`编辑命令 ${item.name}`" :title="item.name" @click="editItem(item)">
                    {{ item.name }}
                  </button>
                  <kbd v-if="item.shortcut" class="ml-auto shrink-0 rounded border bg-background px-1.5 py-0.5 font-mono text-xs text-muted-foreground">{{ item.shortcut }}</kbd>
                </div>
                <div class="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">
                  <button class="flex min-w-0 flex-1 basis-28 cursor-pointer items-center gap-2 rounded-sm text-left outline-none focus-visible:ring-2 focus-visible:ring-ring" :aria-label="`编辑内容 ${item.name || item.content}`" title="点击编辑命令" @click="editItem(item)">
                    <span class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground" :title="item.isHex ? '十六进制' : `行尾：${QUICK_INPUT_LINE_ENDINGS[item.lineEnding]}`">{{ item.isHex ? 'HEX' : '文本' }}</span>
                    <span class="serial-data-font min-w-0 truncate text-sm leading-6" :title="item.content">{{ item.content || '空命令' }}</span>
                  </button>
                  <div class="ml-auto flex shrink-0 items-center gap-1">
                    <Button variant="ghost" size="sm" class="h-8 gap-1 px-2 text-sm" :disabled="busy || !item.content || transportUnavailable(item)" :aria-label="`填入发送框 ${item.name || item.content}`" :title="transportUnavailable(item) ? sendDisabledReason(item) : '填入主发送框，修改后再发送'" @click="fillItem(item)">
                      <ArrowDownToLine class="size-3.5" /> 填入发送框
                    </Button>
                    <Button v-if="!item.fillOnly" variant="outline" size="sm" class="h-8 gap-1 px-2 text-sm" :disabled="!!sendDisabledReason(item) || !item.content" :title="sendDisabledReason(item) || '发送命令'" :aria-label="`发送命令 ${item.name || item.content}`" @click="sendItem(item)">
                      <Send class="size-3.5" />
                      {{ sendingId === item.id ? '发送中' : '发送' }}
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger as-child>
                        <Button variant="ghost" size="icon" class="size-8" :aria-label="`命令菜单 ${item.name || item.content}`">
                          <MoreHorizontal class="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem @select="editItem(item)">
                          <Pencil /> 编辑命令
                        </DropdownMenuItem>
                        <DropdownMenuItem @select="duplicateItem(item)">
                          <Copy /> 创建副本
                        </DropdownMenuItem>
                        <DropdownMenuSub v-if="config.groups.length > 1">
                          <DropdownMenuSubTrigger>移动到分组</DropdownMenuSubTrigger>
                          <DropdownMenuSubContent>
                            <DropdownMenuItem v-for="target in config.groups.filter(entry => entry.id !== group.id)" :key="target.id" @select="moveItem(item, target)">
                              {{ target.name }}
                            </DropdownMenuItem>
                          </DropdownMenuSubContent>
                        </DropdownMenuSub>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem class="text-destructive" @select="deleteItem(item)">
                          <Trash2 /> 删除命令
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                </div>
                <p v-if="item.description" class="text-xs leading-5 text-muted-foreground">
                  {{ item.description }}
                </p>
              </div>
            </article>
          </template>
        </draggable>
        <div v-if="!group.items.length" class="flex flex-col items-center gap-3 px-4 py-16 text-center">
          <Keyboard class="size-8 text-muted-foreground/40" />
          <div class="space-y-1">
            <p class="text-sm font-medium">
              保存常用命令，一键发送
            </p>
            <p class="text-xs text-muted-foreground">
              为这个分组添加第一条文本或 HEX 命令
            </p>
          </div>
        </div>
        <Button variant="outline" class="mt-2 h-10 w-full gap-1.5 border-dashed bg-transparent text-muted-foreground shadow-none hover:text-foreground" @click="editItem()">
          <Plus class="size-4" /> 新增命令
        </Button>
        <Button v-if="group.presetId === BD_BT26_PRESET_ID" variant="ghost" class="mt-1 h-9 w-full gap-1.5 text-xs text-muted-foreground hover:text-foreground" @click="confirmRestoreBdBt26">
          <RotateCcw class="size-3.5" /> 恢复 BD-BT26 预置命令
        </Button>
      </TabsContent>
    </Tabs>
    <footer class="flex h-9 shrink-0 items-center gap-1.5 border-t px-4 text-[11px] text-muted-foreground" aria-live="polite">
      <span class="size-1.5 shrink-0 rounded-full" :class="connected ? 'bg-emerald-500' : 'bg-muted-foreground/40'" />
      <span class="truncate">{{ !connected ? '连接设备后即可发送' : busy ? '正在发送…' : lastSentId ? '命令已发送' : '点击发送，或使用已绑定的快捷键' }}</span>
    </footer>
  </section>

  <Dialog v-model:open="editorOpen">
    <DialogContent class="max-h-[90dvh] overflow-y-auto" @close-auto-focus.prevent>
      <DialogHeader>
        <DialogTitle>{{ editingId ? '编辑命令' : '新增命令' }}</DialogTitle>
        <DialogDescription>保存在“{{ config.groups.find(group => group.id === editingGroupId)?.name }}”分组中。</DialogDescription>
      </DialogHeader>
      <form class="space-y-4" @submit.prevent="saveItem">
        <div class="space-y-1.5">
          <label for="quick-command-name" class="text-sm font-medium">名称 <span class="font-normal text-muted-foreground">（可选）</span></label>
          <Input id="quick-command-name" v-model="draft.name" placeholder="例如：查询版本" maxlength="120" />
        </div>
        <div class="space-y-1.5">
          <label for="quick-command-description" class="text-sm font-medium">说明 <span class="font-normal text-muted-foreground">（可选）</span></label>
          <textarea id="quick-command-description" v-model="draft.description" class="min-h-16 w-full resize-y rounded-md border bg-transparent px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" placeholder="参数范围、生效时机或操作影响" />
        </div>
        <div class="space-y-1.5">
          <label for="quick-command-format" class="text-sm font-medium">发送格式</label>
          <select id="quick-command-format" v-model="draft.isHex" class="quick-select">
            <option :value="false">
              文本
            </option>
            <option :value="true">
              HEX
            </option>
          </select>
        </div>
        <div class="space-y-1.5">
          <label for="quick-command-content" class="text-sm font-medium">命令内容</label>
          <textarea id="quick-command-content" v-model="draft.content" class="serial-data-font min-h-28 w-full resize-y rounded-md border bg-transparent px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" :placeholder="draft.isHex ? '例如：01 03 00 00 00 02' : '请输入命令内容，支持多行'" spellcheck="false" />
        </div>
        <div v-if="!draft.isHex" class="space-y-1.5">
          <label for="quick-command-ending" class="text-sm font-medium">行尾</label>
          <select id="quick-command-ending" v-model="draft.lineEnding" class="quick-select">
            <option v-for="(label, value) in QUICK_INPUT_LINE_ENDINGS" :key="value" :value="value">
              {{ label }}
            </option>
          </select>
        </div>
        <p v-else class="text-xs text-muted-foreground">
          发送时沿用主发送区的校验位设置，不追加文本行尾。
        </p>
        <div class="flex flex-wrap gap-x-4 gap-y-2 text-sm">
          <label class="flex items-center gap-2">
            <input v-model="draft.fillOnly" type="checkbox" class="size-4 accent-primary">
            仅填入发送框
          </label>
          <label class="flex items-center gap-2">
            <input :checked="draft.transport === 'serial'" type="checkbox" class="size-4 accent-primary" @change="draft.transport = $event.target.checked ? 'serial' : 'current'">
            仅通过 UART 串口
          </label>
          <label class="flex items-center gap-2">
            <input v-model="draft.confirmBeforeSend" type="checkbox" class="size-4 accent-primary" :disabled="draft.fillOnly">
            直接发送前确认
          </label>
        </div>
        <div class="space-y-1.5">
          <label for="quick-command-shortcut" class="text-sm font-medium">发送快捷键 <span class="font-normal text-muted-foreground">（可选）</span></label>
          <div class="flex gap-2">
            <Input id="quick-command-shortcut" :model-value="draft.shortcut" readonly :disabled="draft.fillOnly" placeholder="点击这里，按下要绑定的按键" @keydown="recordShortcut" />
            <Button type="button" variant="outline" :disabled="!draft.shortcut" @click="draft.shortcut = ''; formError = ''">
              清除
            </Button>
          </div>
          <p class="text-xs leading-relaxed text-muted-foreground">
            {{ draft.fillOnly ? '仅填入发送框的命令不绑定发送快捷键，保存时清除已有绑定。' : '支持字母、数字、方向键和功能键组合。面板展开时对所有分组生效；输入文字或打开弹窗时暂停。' }}
          </p>
        </div>
        <p v-if="formError" role="alert" class="text-sm text-destructive">
          {{ formError }}
        </p>
        <DialogFooter>
          <Button type="button" variant="outline" @click="editorOpen = false">
            取消
          </Button>
          <Button type="submit">
            保存命令
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>

  <Dialog v-model:open="groupDialogOpen">
    <DialogContent @close-auto-focus.prevent>
      <DialogHeader>
        <DialogTitle>{{ renamingGroupId ? '重命名分组' : '新增分组' }}</DialogTitle>
        <DialogDescription>按设备、项目或调试场景组织常用命令。</DialogDescription>
      </DialogHeader>
      <form class="space-y-4" @submit.prevent="saveGroup">
        <div class="space-y-1.5">
          <label for="quick-group-name" class="text-sm font-medium">分组名称</label>
          <Input id="quick-group-name" v-model="groupName" placeholder="例如：WiFi 模块" maxlength="40" />
        </div>
        <p v-if="groupError" role="alert" class="text-sm text-destructive">
          {{ groupError }}
        </p>
        <DialogFooter>
          <Button type="button" variant="outline" @click="groupDialogOpen = false">
            取消
          </Button>
          <Button type="submit">
            保存分组
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  </Dialog>

  <Dialog v-model:open="confirmationOpen">
    <DialogContent @close-auto-focus.prevent>
      <DialogHeader>
        <DialogTitle>{{ confirmation?.title }}</DialogTitle>
        <DialogDescription>{{ confirmation?.description }}</DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button variant="outline" @click="confirmation = null">
          取消
        </Button>
        <Button variant="destructive" @click="runConfirmation">
          确认{{ confirmation?.title }}
        </Button>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>

<style scoped>
.quick-select {
  display: block;
  width: 100%;
  height: 2.25rem;
  border: 1px solid var(--border);
  border-radius: 0.375rem;
  background: var(--background);
  padding: 0 0.75rem;
  font-size: 0.875rem;
}
.quick-select:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: 2px;
}
</style>
