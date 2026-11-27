<script setup>
import { ChevronDown } from 'lucide-vue-next'
import { computed } from 'vue'
import FilePayloadCard from '@/components/FilePayload/FilePayloadCard.vue'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import { displayLineEnding } from '@/store/lineEndingFormat'
import { useSendStore } from '@/store/useSendStore'
import AutoSendButton from './components/AutoSendButton.vue'

const {
  sendData,
  draftLineEndingOptions,
  draftSendLineEndingId,
  draftAutoAppendLineEnding,
  onInput,
  send,
  sendType,
  checkAlgorithm,
  checkAlgorithms,
  checkDigitHexFormat,
  reformat,
  isFileSending,
  fileSendProgress,
  selectedFilePayload,
  canSend,
  removeSelectedFile,
  openSelectedFilePreview,
} = useSendStore()

const draftLineEndingName = computed(() => draftLineEndingOptions.value.find(option => option.id === draftSendLineEndingId.value)?.name)
</script>

<template>
  <div class="flex flex-col h-full">
    <div v-if="selectedFilePayload" class="flex-1 min-h-0 p-3">
      <FilePayloadCard
        :payload="selectedFilePayload"
        removable
        :disabled="isFileSending"
        :progress="fileSendProgress"
        @view="openSelectedFilePreview"
        @remove="removeSelectedFile"
      />
    </div>

    <textarea
      v-else
      id="send-panel-input"
      v-model="sendData"
      type="text-area"
      class="serial-data-font flex-1 w-full bg-transparent focus:outline-none focus-visible:outline-none text-sm pt-1 px-3 pb-3"
      style="resize: none"
      autocomplete="send-panel-input"
      @input="onInput"
    />

    <div class="flex flex-wrap items-center justify-end gap-2 p-3">
      <DropdownMenu v-if="!selectedFilePayload && sendType === 'ascii'">
        <DropdownMenuTrigger as-child>
          <Button variant="outline" size="sm" class="mr-auto min-w-0 max-w-full gap-1.5">
            <span class="min-w-0 truncate">换行符 {{ draftLineEndingName }}</span>
            <span class="shrink-0 text-muted-foreground">· {{ draftAutoAppendLineEnding ? '自动添加' : '不自动添加' }}</span>
            <ChevronDown class="size-4 shrink-0 opacity-50" aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="start">
          <DropdownMenuLabel>换行符</DropdownMenuLabel>
          <DropdownMenuRadioGroup v-model="draftSendLineEndingId">
            <DropdownMenuRadioItem v-for="option in draftLineEndingOptions" :key="option.id" :value="option.id">
              <span class="max-w-32 truncate">{{ option.name }}</span>
              <code class="ml-auto max-w-32 truncate text-xs text-muted-foreground">{{ displayLineEnding(option.sequence) }}</code>
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuCheckboxItem v-model="draftAutoAppendLineEnding">
            自动添加换行符
          </DropdownMenuCheckboxItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <TooltipProvider v-if="!selectedFilePayload && sendType === 'hex'">
        <Tooltip>
          <TooltipTrigger>
            <Button as-child variant="ghost" class="w-9 h-9 cursor-pointer p-1.5" @click="reformat">
              <svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 24 24"><!-- Icon from Material Symbols by Google - https://github.com/google/material-design-icons/blob/master/LICENSE --><path fill="currentColor" d="M11 22q-.825 0-1.412-.587T9 20v-4H6q-.825 0-1.412-.587T4 14V7q0-1.65 1.175-2.825T8 3h12v11q0 .825-.587 1.413T18 16h-3v4q0 .825-.587 1.413T13 22zM6 10h12V5h-1v4h-2V5h-1v2h-2V5H8q-.825 0-1.412.588T6 7zm0 4h12v-2H6zm0 0v-2z" /></svg>
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            <p>点击整理发送格式</p>
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>

      <DropdownMenu v-if="!selectedFilePayload && sendType === 'hex'">
        <DropdownMenuTrigger as-child class="cursor-pointer text-md">
          <Button variant="ghost">
            {{
              checkAlgorithm
                ? `${checkAlgorithm}(${checkDigitHexFormat})`
                : "校验位"
            }}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top">
          <DropdownMenuLabel>末尾添加校验位</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuRadioGroup v-model="checkAlgorithm">
            <DropdownMenuRadioItem v-for="(item, index) in checkAlgorithms" :key="index" :value="item.name">
              {{ item.name }}
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="">
              不校验
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>

      <AutoSendButton />

      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger>
            <Button :disabled="!canSend" :class="[canSend ? 'cursor-pointer' : '']" @click="send">
              {{ isFileSending ? `${fileSendProgress}%` : '发送' }}
            </Button>
          </TooltipTrigger>
          <TooltipContent>
            <p>Shift + ↩︎</p>
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </div>
  </div>
</template>
