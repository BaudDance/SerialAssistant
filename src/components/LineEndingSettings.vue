<script setup>
import { Trash2 } from 'lucide-vue-next'
import { computed, ref } from 'vue'
import { displayLineEnding, parseLineEnding } from '@/store/lineEndingFormat'
import { useLineEndingStore } from '@/store/useLineEndingStore'

const { lineEndings, enabledLineEndings, addLineEnding, setLineEndingEnabled, removeLineEnding } = useLineEndingStore()
const adding = ref(false)
const name = ref('')
const sequenceInput = ref('')
const sequence = computed(() => parseLineEnding(sequenceInput.value))
const duplicate = computed(() => lineEndings.value.some(option => option.sequence === sequence.value))

function save() {
  if (!addLineEnding(name.value, sequence.value))
    return
  name.value = ''
  sequenceInput.value = ''
  adding.value = false
}
</script>

<template>
  <section class="space-y-2" aria-labelledby="line-ending-settings">
    <div class="flex items-center justify-between gap-2">
      <h3 id="line-ending-settings" class="text-sm font-medium">
        换行符
      </h3>
      <Button v-if="!adding" type="button" variant="outline" size="sm" @click="adding = true">
        添加换行符
      </Button>
    </div>

    <ul class="divide-y rounded-md border">
      <li v-for="option in lineEndings" :key="option.id" class="flex items-center gap-3 px-3 py-1">
        <Checkbox
          :model-value="option.enabled"
          :aria-label="`启用 ${option.name}`"
          :disabled="option.enabled && enabledLineEndings.length === 1"
          @update:model-value="setLineEndingEnabled(option.id, $event === true)"
        />
        <span class="min-w-0 flex-1 truncate text-sm" :title="option.name">{{ option.name }}</span>
        <code class="max-w-36 truncate text-xs text-muted-foreground" :title="displayLineEnding(option.sequence)">{{ displayLineEnding(option.sequence) }}</code>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          class="size-8"
          :aria-label="`删除 ${option.name}`"
          :disabled="option.enabled && enabledLineEndings.length === 1"
          @click="removeLineEnding(option.id)"
        >
          <Trash2 class="size-4" />
        </Button>
      </li>
    </ul>
    <p v-if="enabledLineEndings.length === 1" class="text-xs text-muted-foreground">
      至少保留一个启用的换行符。
    </p>

    <form v-if="adding" class="space-y-3 rounded-md border p-3" @submit.prevent="save">
      <div class="grid grid-cols-2 gap-3">
        <div class="min-w-0 space-y-1.5">
          <Label for="line-ending-name">名称</Label>
          <Input id="line-ending-name" v-model="name" />
        </div>
        <div class="min-w-0 space-y-1.5">
          <Label for="line-ending-sequence">序列</Label>
          <Input id="line-ending-sequence" v-model="sequenceInput" placeholder="\r\n" />
        </div>
      </div>
      <p v-if="duplicate" class="text-xs text-destructive">
        已有相同序列，可以在列表中启用。
      </p>
      <p v-else-if="sequence" class="break-all text-xs text-muted-foreground">
        序列预览 <code>{{ displayLineEnding(sequence) }}</code>
      </p>
      <div class="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="sm" @click="adding = false">
          取消
        </Button>
        <Button type="submit" size="sm" :disabled="!name.trim() || !sequence || duplicate">
          添加
        </Button>
      </div>
    </form>
  </section>
</template>
