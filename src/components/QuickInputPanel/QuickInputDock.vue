<script setup>
import { useLocalStorage, useWindowSize } from '@vueuse/core'
import { GripVertical } from 'lucide-vue-next'
import { computed, onMounted, onUnmounted, ref } from 'vue'
import QuickInputPanel from './QuickInputPanel.vue'

const DEFAULT_WIDTH = 420
const dock = ref(null)
const preferredWidth = useLocalStorage('layout:quickInputWidth', DEFAULT_WIDTH, { listenToStorageChanges: false })
const { width: windowWidth } = useWindowSize()
const availableWidth = ref(window.innerWidth)
const minimumWidth = computed(() => Math.min(280, Math.max(160, availableWidth.value - 48)))
const maximumWidth = computed(() => Math.max(minimumWidth.value, Math.min(640, availableWidth.value - (windowWidth.value < 900 ? 48 : 480))))
const width = computed(() => Math.min(maximumWidth.value, Math.max(minimumWidth.value, Number(preferredWidth.value) || DEFAULT_WIDTH)))
const dragging = ref(false)
let dragStartX = 0
let dragStartWidth = 0
let pointerId = null
let observer

function setWidth(value) {
  preferredWidth.value = Math.round(Math.max(minimumWidth.value, Math.min(maximumWidth.value, value)))
}

function startResize(event) {
  if (event.button !== 0)
    return
  dragStartX = event.clientX
  dragStartWidth = width.value
  pointerId = event.pointerId
  event.currentTarget.setPointerCapture(pointerId)
  dragging.value = true
  event.preventDefault()
}

function resize(event) {
  if (dragging.value && event.pointerId === pointerId)
    setWidth(dragStartWidth + dragStartX - event.clientX)
}

function stopResize() {
  dragging.value = false
  pointerId = null
}

function resizeWithKeyboard(event) {
  const actions = {
    ArrowLeft: () => setWidth(width.value + (event.shiftKey ? 50 : 10)),
    ArrowRight: () => setWidth(width.value - (event.shiftKey ? 50 : 10)),
    Home: () => setWidth(minimumWidth.value),
    End: () => setWidth(maximumWidth.value),
  }
  if (actions[event.key]) {
    event.preventDefault()
    event.stopPropagation()
    actions[event.key]()
  }
}

onMounted(() => {
  observer = new ResizeObserver(([entry]) => availableWidth.value = entry.contentRect.width)
  observer.observe(dock.value.parentElement)
})
onUnmounted(() => observer?.disconnect())
</script>

<template>
  <aside
    ref="dock"
    class="quick-input-dock relative h-full shrink-0 border-l bg-sidebar"
    :class="{ 'select-none': dragging }"
    :style="{ width: `${width}px` }"
    aria-label="快捷输入侧栏"
  >
    <div
      role="separator"
      aria-label="调节快捷输入面板宽度"
      aria-orientation="vertical"
      :aria-valuenow="width"
      :aria-valuemin="minimumWidth"
      :aria-valuemax="maximumWidth"
      tabindex="0"
      class="absolute inset-y-0 -left-1.5 z-20 w-3 cursor-col-resize touch-none outline-none transition-colors hover:bg-primary/20 focus-visible:bg-primary/30"
      :class="{ 'bg-primary/20': dragging }"
      title="拖动调整宽度，双击恢复默认；方向键微调"
      @pointerdown="startResize"
      @pointermove="resize"
      @pointerup="stopResize"
      @pointercancel="stopResize"
      @lostpointercapture="stopResize"
      @keydown="resizeWithKeyboard"
      @dblclick="setWidth(DEFAULT_WIDTH)"
    >
      <span class="pointer-events-none absolute top-1/2 left-1/2 flex h-5 w-3 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-[3px] border border-border bg-muted text-muted-foreground" aria-hidden="true">
        <GripVertical class="size-2.5 shrink-0" />
      </span>
    </div>
    <QuickInputPanel />
  </aside>
</template>

<style scoped>
@media (max-width: 899px) {
  .quick-input-dock {
    position: absolute;
    inset: 0 0 0 auto;
    z-index: 30;
    max-width: calc(100% - 3rem);
    box-shadow: -8px 0 24px rgb(0 0 0 / 0.08);
  }
}
</style>
