<script setup>
import { X } from 'lucide-vue-next'
import { onBeforeUnmount, onMounted, ref } from 'vue'

defineEmits(['close'])

const state = ref('loading')
const entries = ref([])
const controller = new AbortController()
const timeFormat = new Intl.DateTimeFormat('zh-CN', { timeStyle: 'medium' })
const decoder = new TextDecoder('utf-8', { fatal: true })
let timer

const messages = {
  loading: '正在读取本机活动…',
  waiting: '等待 serialctl 打开串口。',
  upgrade: '请在当前串口任务结束后重启 serialctl 后台进程。',
  unsupported: '本机 Agent 活动目前支持 Windows。',
  error: '暂时无法读取本机活动，正在重试。',
  ready: '等待新的串口操作。',
}
const operations = {
  'session open': '打开串口',
  'session close': '关闭串口',
  'send': '发送',
  'wait': '等待应答',
  'transact': '发送并等待应答',
  'capture': '采集',
  'capture triggered': '触发采集',
}
const statuses = { started: '开始', completed: '完成', failed: '失败' }

function payload(base64) {
  const bytes = Uint8Array.from(atob(base64), character => character.charCodeAt(0))
  try {
    const text = decoder.decode(bytes)
    const hasControlBytes = bytes.some(byte => (byte < 32 && ![9, 10, 13].includes(byte)) || byte === 127)
    if (!hasControlBytes)
      return text.replaceAll('\r', '␍').replaceAll('\n', '␊')
  }
  catch {
    // Binary payloads use the same hex display as other control bytes.
  }
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join(' ').toUpperCase()
}

async function refresh() {
  try {
    const response = await fetch('/__serialctl/activity', {
      headers: { 'X-Serialctl-Activity': '1' },
      signal: controller.signal,
    })
    if (!response.ok)
      throw new Error('Activity unavailable')
    const result = await response.json()
    state.value = result.state
    if (result.entries) {
      entries.value = result.entries.reverse().map(entry => ({
        ...entry,
        content: entry.bytes ? payload(entry.bytes) : entry.code,
        label: entry.direction === 'tx' ? '发送 TX' : entry.direction === 'rx' ? '接收 RX' : operations[entry.operation],
        clock: timeFormat.format(new Date(entry.time)),
      }))
    }
  }
  catch {
    state.value = 'error'
  }
  if (!controller.signal.aborted)
    timer = setTimeout(refresh, 1000)
}

onMounted(refresh)
onBeforeUnmount(() => {
  controller.abort()
  clearTimeout(timer)
})
</script>

<template>
  <aside
    id="agent-activity"
    aria-labelledby="agent-activity-title"
    class="absolute inset-y-0 right-0 z-20 flex w-80 max-w-[calc(100%-3rem)] flex-col border-l bg-sidebar shadow-lg lg:static lg:shrink-0 lg:shadow-none"
  >
    <header class="flex min-h-11 items-center justify-between gap-2 border-b px-3">
      <h2 id="agent-activity-title" class="text-sm font-semibold">
        Agent 活动
      </h2>
      <Button variant="ghost" size="icon" class="size-7" aria-label="关闭 Agent 活动" @click="$emit('close')">
        <X class="size-4" />
      </Button>
    </header>

    <p v-if="state !== 'ready' || !entries.length" class="px-3 py-3 text-sm text-muted-foreground" role="status">
      {{ messages[state] }}
    </p>
    <ol class="min-h-0 flex-1 divide-y overflow-y-auto">
      <li v-for="entry in entries" :key="entry.id" class="px-3 py-2">
        <div class="flex items-baseline justify-between gap-2 text-xs">
          <span class="font-medium">{{ entry.label }} <span v-if="entry.port" class="font-mono">{{ entry.port }}</span></span>
          <time :datetime="entry.time" class="shrink-0 text-muted-foreground">{{ entry.clock }}</time>
        </div>
        <p
          v-if="entry.status || entry.byteLength"
          class="mt-1 text-xs text-muted-foreground"
          :class="{ 'text-destructive': entry.status === 'failed' }"
        >
          {{ entry.status ? statuses[entry.status] : `${entry.byteLength} 字节` }}
        </p>
        <pre v-if="entry.content" class="mt-1 whitespace-pre-wrap break-all rounded bg-muted px-2 py-1 font-mono text-xs">{{ entry.content }}</pre>
      </li>
    </ol>
  </aside>
</template>
