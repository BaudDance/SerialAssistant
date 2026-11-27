<script setup>
import LineEndingSettings from '@/components/LineEndingSettings.vue'
import SerialDataFontSetting from '@/components/SerialDataFontSetting.vue'
import { useDataCode } from '@/composables/useDataCode/useDataCode'
import { useSerialStore } from '@/store/useSerialStore'
import { dialogKeys, useDialog } from './composable'

const { visible } = useDialog()
const { dataCode } = useDataCode()
const { hasDecTyps } = useSerialStore()
</script>

<template>
  <Dialog v-model:open="visible[dialogKeys.setting]">
    <DialogContent class="max-h-[calc(100dvh-2rem)] max-w-lg overflow-y-auto">
      <div>
        <DialogHeader>
          <DialogTitle>设置</DialogTitle>
          <DialogDescription>
            应用程序配置
          </DialogDescription>
        </DialogHeader>

        <div class="space-y-4 mt-4">
          <LineEndingSettings />

          <SerialDataFontSetting />

          <div class="flex h-9">
            <Label class="w-36">中文编码</Label>
            <Select v-model="dataCode">
              <SelectTrigger class="w-full">
                <SelectValue placeholder="请选择中文编码方式" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="UTF-8">
                    UTF-8
                  </SelectItem>
                  <SelectItem value="GBK">
                    GBK
                  </SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>
          </div>

          <div class="flex h-9">
            <Label class="w-36">十进制格式</Label>
            <div class="w-full flex items-center">
              <Checkbox v-model="hasDecTyps" />
            </div>
          </div>
        </div>
      </div>
    </DialogContent>
  </Dialog>
</template>
