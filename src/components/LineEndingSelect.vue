<script setup>
import { displayLineEnding } from '@/store/lineEndingFormat'

defineProps({
  label: { type: String, required: true },
  options: { type: Array, required: true },
})

const selected = defineModel({ type: String, required: true })
</script>

<template>
  <div class="flex min-w-0 items-center gap-2">
    <span class="shrink-0 text-sm">{{ label }}</span>
    <Select v-model="selected">
      <SelectTrigger size="sm" class="min-w-0 max-w-40" :aria-label="label">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem v-for="option in options" :key="option.id" :value="option.id">
          <span class="truncate">{{ option.name }}</span>
          <code class="ml-1 truncate text-xs text-muted-foreground">{{ displayLineEnding(option.sequence) }}</code>
        </SelectItem>
      </SelectContent>
    </Select>
  </div>
</template>
