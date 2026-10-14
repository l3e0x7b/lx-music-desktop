<template>
  <material-modal :show="show" :bg-close="bgClose" :teleport="teleport" @close="handleClose">
    <main :class="$style.main">
      <h2>{{ info.name }}<br>{{ info.singer }}</h2>
      <!-- mbz 占位曲目：音质按钮上方合并版本下拉（选定版本后音质按钮才可用） -->
      <select v-if="isMbzChoiceVisible" v-model="selectedVersionId" :class="$style.versionSelect" @change="handleVersionChange">
        <option value="" disabled>{{ $t('search__mbz_match_choose_placeholder') }}</option>
        <template v-if="mbzChoices.loading">
          <option value="" disabled>{{ $t('search__mbz_match_loading') }}</option>
        </template>
        <template v-else-if="!mbzChoices.items.length">
          <option value="" disabled>{{ $t('search__mbz_match_empty') }}</option>
        </template>
        <template v-else>
          <option v-for="item in mbzChoices.items" :key="item.musicInfo.id" :value="item.musicInfo.id">{{ formatMusicOptionText(item.musicInfo) }}</option>
        </template>
      </select>
      <base-btn v-for="quality in qualitys" :key="quality.type" :class="$style.btn" :disabled="isMbzChoiceVisible && !selectedVersion" @click="handleClick(quality.type)">
        {{ getTypeName(quality.type) }}{{ quality.size && ` - ${quality.size.toUpperCase()}` }}
      </base-btn>
    </main>
  </material-modal>
</template>

<script>
import { qualityList } from '@renderer/store'
import { createDownloadTasks } from '@renderer/store/download/action'
import { formatMusicOptionText } from '@renderer/utils'

export default {
  props: {
    show: {
      type: Boolean,
      default: false,
    },
    musicInfo: {
      type: [Object, null],
      required: true,
    },
    listId: {
      type: String,
      default: '',
    },
    bgClose: {
      type: Boolean,
      default: true,
    },
    teleport: {
      type: String,
      default: '#root',
    },
    // mbz 版本候选（含 items/loading 的响应式状态）；null=非 mbz 场景，不渲染版本下拉
    mbzChoices: {
      type: [Object, null],
      default: null,
    },
  },
  emits: ['update:show'],
  setup() {
    return {
      qualityList,
      formatMusicOptionText,
    }
  },
  data() {
    return {
      // mbz 版本下拉的选中项（MusicInfo）；未选定时为 null，音质按钮不可用
      selectedVersion: null,
      selectedVersionId: '',
    }
  },
  computed: {
    info() {
      // mbz 占位曲目选定版本后以所选版本为准（音质列表来自所选版本）
      return this.selectedVersion || this.musicInfo || {}
    },
    isMbzChoiceVisible() {
      // Boolean 收敛：mbzChoices 为对象时返回其真值，语义与类型双明确
      return Boolean(this.mbzChoices && typeof this.musicInfo?.id == 'string' && this.musicInfo.id.startsWith('mbz__'))
    },
    sourceQualityList() {
      return this.qualityList[this.musicInfo.source] || []
    },
    qualitys() {
      return this.info.meta?.qualitys?.filter(quality => this.checkSource(quality.type)) || []
    },
  },
  watch: {
    show(val) {
      if (val) {
        this.selectedVersion = null
        this.selectedVersionId = ''
      }
    },
  },
  methods: {
    handleClick(quality) {
      void createDownloadTasks([this.info], quality, this.listId)
      this.handleClose()
    },
    handleVersionChange() {
      this.selectedVersion = this.mbzChoices?.items?.find(item => item.musicInfo.id == this.selectedVersionId)?.musicInfo ?? null
    },
    handleClose() {
      this.$emit('update:show', false)
    },
    getTypeName(quality) {
      switch (quality) {
        case 'flac24bit':
          return this.$t('download__lossless') + ' FLAC Hires'
        case 'flac':
        case 'ape':
        case 'wav':
          return this.$t('download__lossless') + ' ' + quality.toUpperCase()
        case '320k':
          return this.$t('download__high_quality') + ' ' + quality.toUpperCase()
        case '192k':
        case '128k':
          return this.$t('download__normal') + ' ' + quality.toUpperCase()
      }
    },
    checkSource(quality) {
      return this.sourceQualityList.includes(quality)
    },
  },
}
</script>


<style lang="less" module>
@import '@renderer/assets/styles/layout.less';

.main {
  padding: 15px;
  max-width: 400px;
  min-width: 200px;
  display: flex;
  flex-flow: column nowrap;
  justify-content: center;
  h2 {
    font-size: 13px;
    color: var(--color-font);
    line-height: 1.3;
    text-align: center;
    margin-bottom: 15px;
  }
}

.btn {
  display: block;
  margin-bottom: 15px;
  &:last-child {
    margin-bottom: 0;
  }
}

.versionSelect {
  // 与艺术家选择弹窗下拉（SearchInput.vue .artistChoiceSelect）同款样式
  display: block;
  width: 100%;
  box-sizing: border-box;
  font-size: 13px;
  color: var(--color-font);
  background-color: transparent;
  border: 1px solid var(--color-300);
  border-radius: 4px;
  padding: 6px 8px;
  margin-bottom: 15px;
  cursor: pointer;
  outline: none;
}

</style>
