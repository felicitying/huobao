<template>
  <div class="studio" v-if="drama">
    <StudioTopbar
      :drama-title="drama.title"
      :episode-number="episodeNumber"
      :active-stage="activeMainStage"
      :current-sub-stage-label="currentSubStageLabel"
      :pipeline-progress="pipelineProgress"
      :pipeline-total="pipelineTotal"
      :role-count="chars.length"
      :shot-count="sbs.length"
      v-model:chat-model="chatModel"
      v-model:image-model="imageModel"
      v-model:video-model="videoModel"
      v-model:episode-resolution="episodeResolution"
      :text-model-options="textModelOptions"
      :image-model-options="imageModelOptions"
      :video-model-options="videoModelOptions"
      :resolution-options="resolutionOptions"
      :text-model-multi-cfg="textModelMultiCfg"
      :image-model-multi-cfg="imageModelMultiCfg"
      :video-model-multi-cfg="videoModelMultiCfg"
      :active-task-count="genTaskActiveCount"
      @back="navigateTo(`/drama/${dramaId}`)"
      @start-tour="startTour('episode', EPISODE_TOUR, t)"
      @refresh="refresh"
      @open-tasks="openTaskDrawer"
    >
      <template #production>
        <button class="btn btn-primary btn-sm production-open" type="button" @click="productionDialog.showModal()">
          <Clapperboard :size="14" />{{ productionRunning ? '制作中' : '一键制作' }}
        </button>
      </template>
    </StudioTopbar>
    <dialog ref="productionDialog" class="production-dialog" aria-labelledby="production-title">
      <h2 id="production-title">一键制作 · 第 {{ episodeNumber }} 集</h2>
      <p>{{ dramaAspectRatio }} · {{ episodeParamsBrief() }}</p>
      <p>标准剧本 → 资产提取 → 分镜与优化 → 补图 → 16:9 九宫格 → 顺序生成视频 → 合成</p>
      <p v-if="isCloudPreview">当前是只读演示。请在本地或自建后端配置模型后使用。此页面不会提交付费任务。</p>
      <template v-else>
        <fieldset :disabled="productionRunning">
          <label>前几段出片（0 为整集）<input type="number" min="0" v-model.number="productionLimits.limit" /></label>
          <label>新增图片上限（含九宫格）<input type="number" min="0" v-model.number="productionLimits.maxImages" /></label>
          <label>新增视频任务上限（含拆段）<input type="number" min="0" v-model.number="productionLimits.maxVideos" /></label>
        </fieldset>
        <p>将调用已配置的付费模型。上限按任务数计算，文本另计。复用已有剧本、分镜和媒体，补齐本集资产图。请保持此页打开。</p>
        <p v-if="productionStatus" role="status">{{ productionStatus }}</p>
      </template>
      <footer>
        <button class="btn" @click="productionDialog.close()">{{ productionRunning ? '收起' : '关闭' }}</button>
        <button v-if="productionRunning" class="btn" @click="productionAbort?.abort()">停止后续提交</button>
        <button v-else-if="!isCloudPreview" class="btn btn-primary production-start" @click="startProduction">确认上限并制作</button>
      </footer>
    </dialog>

    <div class="studio-body">
      <StudioSidebar
        :collapsed="sidebarCollapsed"
        :sections="sidebarSections"
        :active-sub-step-key="activeSubStepKey"
        :current-stage-label="currentStageLabel"
        :current-main-idx="currentMainIdx"
        :main-progress-steps="mainProgressSteps"
        :section-state="sectionState"
        :main-stage-done="mainStageDone"
        @toggle-collapse="toggleSidebar"
        @select-sub-step="goSubStep"
        @select-main-stage="goMainStage"
        @refresh="refresh"
      />
      <!-- ========== MAIN CONTENT ========== -->
      <main class="main">
      <div v-if="constraintMismatch" class="constraint-banner">
        <AlertTriangle :size="14" />
        <div class="constraint-banner-body">
          <strong class="constraint-banner-title">{{ t('episode.constraint.title') }}</strong>
          <span v-if="constraintMismatch.count" class="constraint-banner-text">{{ t('episode.constraint.countMismatch', { expected: constraintMismatch.expectedCount, actual: constraintMismatch.actualCount }) }}</span>
          <span v-if="constraintMismatch.durations.length" class="constraint-banner-text">{{ t('episode.constraint.durationMismatch', { target: constraintMismatch.segmentDuration, n: constraintMismatch.durations.length, list: constraintMismatch.durations.join('、') }) }}</span>
        </div>
        <button type="button" class="btn btn-sm" :disabled="rn" @click="doBreakdown">{{ t('episode.constraint.rebreak') }}</button>
        <button type="button" class="btn btn-ghost btn-sm" :aria-label="t('episode.constraint.dismiss')" @click="constraintCheck = null"><X :size="12" /></button>
      </div>
      <StageScriptPanel
        v-if="panel === 'script'"
        :script-step="scriptStep"
        :episode-id="epId"
        v-model:local-raw="localRaw"
        v-model:local-script="localScript"
        :raw-content="rawContent"
        :script-content="scriptContent"
        :raw-len="rawLen"
        :script-len="scriptLen"
        :running="rn"
        :running-type="rt"
        :agent-step-label="agentStepLabel"
        :has-storyboards="sbs.length > 0"
        :storyboard-list="step01Lists.storyboardList"
        :optimized-list="step01Lists.optimizedList"
        :optimized="step01Optimized"
        :optimize-summary="step01Optimize.summary"
        :optimized-at="step01Optimize.optimizedAt"
        :original-loading="step01OriginalLoading"
        :chars="chars"
        :scenes="scenes"
        :prop-items="propItems"
        :segment-duration="episodeSegmentDuration"
        :storyboard-count="episodeStoryboardCount"
        :duration-locked="episodeDurationLocked"
        :locked-duration="episodeSegmentDuration"
        v-model:output-tab="step01OutputTab"
        @save-raw="onSaveRaw"
        @save-script="onSaveScript"
        @next-step="onNextStep"
        @skip-rewrite="skipRewrite"
        @rewrite="doRewrite"
        @start-storyboard="startStoryboard"
        @optimize-storyboards="optimizeStoryboards"
        @abort="abortAgent"
        @open-snapshots="openSnapshots('script')"
        @view-snapshot="openSnapshots('storyboards')"
        @storyboard-saved="onStep01StoryboardSaved"
        @open-params="openEpisodeParams"
      />

      <!-- ===== PRODUCTION PANEL ===== -->
      <div v-else-if="panel === 'production'" class="content-panel">
        <!-- Guard: current production step prerequisites -->
        <div v-if="productionBlockMessage" class="step-empty" style="flex:1">
          <div class="empty-visual">
            <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>
          </div>
          <div class="empty-title">{{ t('episode.prod.notReady') }}</div>
          <div class="empty-desc">{{ productionBlockMessage }}</div>
          <button class="btn btn-primary" @click="goProductionBlockTarget">{{ productionBlockActionLabel }}</button>
        </div>

        <template v-else>
          <!-- Sub: Assets (Step 2) -->
          <div v-if="prodTab === 'assets'" class="prod-content">
            <div class="wizard-step-bar">
              <div class="wizard-step-info">
                <span class="wizard-badge">STEP 02</span>
                <h2 class="wizard-step-title">{{ locale.startsWith('zh') ? '角色、场景与道具' : t('episode.prod.assets') }}</h2>
                <span class="tag mono">{{ t('episode.prod.readyCount', { ready: assetReadyCount, total: assetTotalCount }) }}</span>
                <div class="seg asset-cat-seg">
                  <button type="button" class="seg-item" :class="{ on: assetCategoryFilter === 'all' }" @click="assetCategoryFilter = 'all'">
                    {{ t('index.status.all') }}
                  </button>
                  <button type="button" class="seg-item" :class="{ on: assetCategoryFilter === 'character' }" @click="assetCategoryFilter = 'character'">
                    {{ t('common.role') }} ({{ visualChars.length }})
                  </button>
                  <button type="button" class="seg-item" :class="{ on: assetCategoryFilter === 'scene' }" @click="assetCategoryFilter = 'scene'">
                    {{ t('common.scene') }} ({{ scenes.length }})
                  </button>
                  <button type="button" class="seg-item" :class="{ on: assetCategoryFilter === 'prop' }" @click="assetCategoryFilter = 'prop'">
                    {{ t('common.prop') }} ({{ propItems.length }})
                  </button>
                </div>
              </div>
              <div class="wizard-step-actions asset-bar-actions">
                <button
                  v-for="et in EXTRACT_TARGETS"
                  :key="et.key"
                  class="btn btn-sm asset-btn-extract"
                  :disabled="isExtracting(et.key)"
                  @click="doExtract(et.key)"
                >
                  <Loader2 v-if="isExtracting(et.key)" :size="11" class="animate-spin" />
                  <svg v-else width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
                  {{ (et.key === 'characters' ? chars.length : et.key === 'scenes' ? scenes.length : propItems.length) ? t('episode.prod.reextract', { type: et.label }) : t('episode.prod.extract', { type: et.label }) }}
                </button>
                <span class="asset-bar-divider" />
                <button class="btn btn-sm asset-btn-batch" @click="batchCharImages">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
                  {{ t('episode.prod.batchChar') }}
                </button>
                <button class="btn btn-sm asset-btn-batch" @click="batchSceneImages">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
                  {{ t('episode.prod.batchScene') }}
                </button>
                <button class="btn btn-sm asset-btn-batch" @click="batchPropImages">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
                  {{ t('episode.prod.batchProp') }}
                </button>
                <span class="asset-bar-divider" />
                <button type="button" class="btn btn-primary btn-sm" @click="goMainStage('videos')">
                  {{ t('episode.prod.videos') }}
                  <ArrowRight :size="14" />
                </button>
              </div>
            </div>
            <div v-if="extractingTargets.length && !chars.length && !scenes.length && !propItems.length" class="step-loading">
              <Loader2 :size="24" class="animate-spin" style="color:var(--accent)" />
              <div class="loading-text">{{ t('episode.prod.extractingTypes', { types: extractingLabels }) }}</div>
            </div>
            <div v-else-if="!chars.length && !scenes.length && !propItems.length" class="step-empty asset-empty-state">
              <div class="empty-visual">
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
              </div>
              <div class="empty-title">{{ t('episode.prod.emptyTitle') }}</div>
              <div class="empty-desc">{{ t('episode.prod.emptyDesc') }}</div>
              <button class="btn btn-primary" :disabled="!!extractingTargets.length" @click="doExtractAll">
                <Loader2 v-if="extractingTargets.length" :size="13" class="animate-spin" />
                <svg v-else width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
                {{ extractingTargets.length ? t('episode.prod.extractingTypesDots', { types: extractingLabels }) : t('episode.prod.startExtract') }}
              </button>
            </div>
            <template v-else>
            <template v-if="assetCategoryFilter === 'all' || assetCategoryFilter === 'character'">
            <div class="asset-section-title">
              {{ t('common.role') }}
              <button class="asset-add-btn" @click="openAssetCreate('character')"><Plus :size="11" /> {{ t('common.add') }}</button>
            </div>
            <template v-if="visualChars.length">
            <div class="character-asset-grid">
              <article
                v-for="c in visualChars"
                :key="c.id"
                class="card character-asset-card"
                tabindex="0"
                role="button"
                @click="openAssetDetail('character', c)"
                @keydown.enter.self.prevent="openAssetDetail('character', c)"
                @keydown.space.self.prevent="openAssetDetail('character', c)"
              >
                <button class="asset-del-btn" :title="t('episode.asset.delChar')" @click.stop="askDeleteAsset('character', c)"><X :size="11" /></button>
                <div class="character-asset-main">
                  <div class="character-asset-overview"><div class="character-portrait">
                      <img
                        v-if="c.image_url || c.imageUrl"
                        :src="thumbOf(assetImageSrc(c))"
                        class="previewable-image"
                        loading="lazy"
                        @error="thumbFallback($event, assetImageSrc(c))"
                        @click.stop="openImageViewer(assetImageSrc(c), t('episode.asset.charImageTitle', { name: c.name }))"
                      />
                      <div v-else class="character-portrait-empty">
                        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
                      </div>
                      <span class="asset-cover-badge" :class="(c.image_url || c.imageUrl) ? 'is-ready' : (isPendingCharImage(c.id) ? 'is-pending' : '')">
                        {{ (c.image_url || c.imageUrl) ? t('episode.asset.portraitReady') : (isPendingCharImage(c.id) ? t('episode.asset.portraitPending') : t('episode.asset.portraitTodo')) }}
                      </span>
                    </div>

                    <div class="character-asset-head">
                      <div class="character-title-block">
                        <div class="character-name-row">
                          <strong class="character-name">{{ c.name }}</strong>
                          <span class="tag">{{ c.role || t('common.role') }}</span>
                          <span v-if="c.stylings?.length" class="tag tag-accent">{{ t('episode.styling.countBadge', { n: c.stylings.length + 1 }) }}</span>
                        </div>
                        <div class="character-visual-summary" :title="characterVisualSummary(c)">
                          <span>{{ t('episode.asset.appearance') }}{{ characterAppearanceValue(c) }}</span>
                          <span>{{ t('episode.asset.styling') }}{{ characterStylingValue(c) }}</span>
                        </div>
                      </div>
                      <button class="btn btn-sm character-gen-btn" :disabled="isPendingCharImage(c.id)" @click.stop="genCharImg(c.id)">
                        <Loader2 v-if="isPendingCharImage(c.id)" :size="11" class="animate-spin" />
                        {{ (c.image_url || c.imageUrl) ? t('episode.asset.regen') : (isPendingCharImage(c.id) ? t('episode.asset.generating') : t('episode.asset.generate')) }}
                      </button>
                      <button class="btn btn-sm" :title="t('episode.asset.uploadCharImage')" :disabled="isUploadingAsset('character', c.id)" @click.stop="uploadAssetImage('character', c.id)">
                        <Loader2 v-if="isUploadingAsset('character', c.id)" :size="11" class="animate-spin" />
                        <svg v-else width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                        {{ t('episode.asset.upload') }}
                      </button>
                      <button
                        class="btn btn-sm asset-pull-btn"
                        :class="isAssetImageLocal(c) ? 'is-local' : 'is-pull-needed'"
                        :title="isAssetImageLocal(c) ? t('episode.asset.pullLocalHint') : t('episode.asset.pullHint')"
                        :disabled="isPullingAsset('character', c.id)"
                        @click.stop="pullAssetImage('character', c.id)"
                      >
                        <Loader2 v-if="isPullingAsset('character', c.id)" :size="11" class="animate-spin" />
                        <CheckCircle2 v-else-if="isAssetImageLocal(c)" :size="11" />
                        <DownloadCloud v-else :size="11" />
                        <template v-if="isAssetImageLocal(c) && !isPullingAsset('character', c.id)">{{ t('episode.asset.pullLocal') }}</template>
                        <template v-else>{{ t('episode.asset.pull') }}</template>
                      </button>
                    </div>
                  </div>
                  <div class="character-styling-strip" @click.stop>
                    <button
                      type="button"
                      class="character-styling-pill is-default"
                      @click="openAssetDetail('character', c, null)"
                    >
                      <span :class="['dot', (c.image_url || c.imageUrl) ? 'ok' : (isPendingCharImage(c.id) ? 'pending' : '')]" />
                      <span>{{ t('episode.styling.defaultTab') }}</span>
                    </button>
                    <button
                      v-for="st in (c.stylings || [])"
                      :key="st.id"
                      type="button"
                      class="character-styling-pill"
                      @click="openAssetDetail('character', c, st.id)"
                    >
                      <span :class="['dot', (st.image_url || st.imageUrl) ? 'ok' : (isPendingStylingImage(st.id) ? 'pending' : '')]" />
                      <span>{{ st.name }}</span>
                    </button>
                    <button
                      type="button"
                      class="character-styling-pill is-add"
                      :title="t('episode.styling.addCard')"
                      @click="openAssetDetail('character', c, null)"
                    >
                      <Plus :size="10" />
                      <span>{{ t('episode.styling.addShort') }}</span>
                    </button>
                  </div>
                  <div class="asset-final-prompt" :title="c.final_prompt || c.finalPrompt || ''">
                    <span class="afp-label">{{ t('episode.asset.finalPromptTurnaround') }}</span>
                    <span :class="['afp-text', !(c.final_prompt || c.finalPrompt) && 'dim']">{{ c.final_prompt || c.finalPrompt || t('episode.asset.finalPromptAutoTurnaround') }}</span>
                  </div>
                  <CharacterVoice :character="c" @updated="updateCharacterVoice" />
                </div>
            </article>
            </div>
            </template>
            </template>

            <template v-if="assetCategoryFilter === 'all' || assetCategoryFilter === 'scene'">
            <div class="asset-section-title">
              {{ t('common.scene') }}
              <button class="asset-add-btn" @click="openAssetCreate('scene')"><Plus :size="11" /> {{ t('common.add') }}</button>
            </div>
            <template v-if="scenes.length">
            <div class="asset-grid">
              <div
                v-for="s in scenes"
                :key="s.id"
                class="card asset-card asset-click-card"
                tabindex="0"
                role="button"
                @click="openAssetDetail('scene', s)"
                @keydown.enter.prevent="openAssetDetail('scene', s)"
                @keydown.space.prevent="openAssetDetail('scene', s)"
              >
                <button class="asset-del-btn" :title="t('episode.asset.delScene')" @click.stop="askDeleteAsset('scene', s)"><X :size="11" /></button>
                <div class="asset-cover wide">
                  <img
                    v-if="s.image_url || s.imageUrl"
                    :src="thumbOf(assetImageSrc(s))"
                    class="previewable-image"
                    loading="lazy"
                    @error="thumbFallback($event, assetImageSrc(s))"
                    @click.stop="openImageViewer(assetImageSrc(s), t('episode.asset.sceneImageTitle', { name: s.location }))"
                  />
                  <div v-else class="asset-cover-empty">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>
                  </div>
                  <span class="asset-cover-badge" :class="(s.image_url || s.imageUrl) ? 'is-ready' : (isPendingSceneImage(s.id) ? 'is-pending' : '')">{{ (s.image_url || s.imageUrl) ? t('episode.asset.ready') : (isPendingSceneImage(s.id) ? t('episode.asset.generating') : t('episode.asset.todo')) }}</span>
                </div>
                <div class="asset-body">
                  <div class="asset-name" :title="s.location">{{ s.location }}</div>
                  <div class="asset-meta asset-desc dim" :title="sceneDescriptionValue(s)">{{ sceneDescriptionValue(s) }}</div>
                  <div v-if="sceneLightingValue(s)" class="asset-meta asset-light dim" :title="sceneLightingValue(s)">{{ t('episode.asset.lighting') }}{{ sceneLightingValue(s) }}</div>
                  <div class="asset-meta asset-final" :class="{ dim: !(s.final_prompt || s.finalPrompt) }" :title="s.final_prompt || s.finalPrompt || ''">
                    <span class="afp-label">{{ t('episode.asset.finalPromptFixed') }}</span>
                    {{ s.final_prompt || s.finalPrompt || t('episode.asset.finalPromptAutoFixed') }}
                  </div>
                </div>
                <div class="asset-foot">
                  <span :class="['dot', (s.image_url || s.imageUrl) && 'ok', isPendingSceneImage(s.id) && 'pending']" />
                  <button class="btn btn-sm ml-auto" :title="t('episode.asset.uploadSceneImage')" :disabled="isUploadingAsset('scene', s.id)" @click.stop="uploadAssetImage('scene', s.id)">
                    <Loader2 v-if="isUploadingAsset('scene', s.id)" :size="11" class="animate-spin" />
                    <svg v-else width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                    {{ t('episode.asset.upload') }}
                  </button>
                  <button class="btn btn-sm" :disabled="isPendingSceneImage(s.id)" @click.stop="genSceneImg(s.id)">
                    <Loader2 v-if="isPendingSceneImage(s.id)" :size="11" class="animate-spin" />
                    {{ (s.image_url || s.imageUrl) ? t('episode.asset.regen') : (isPendingSceneImage(s.id) ? t('episode.asset.generating') : t('episode.asset.generate')) }}
                  </button>
                  <button
                    class="btn btn-sm asset-pull-btn"
                    :class="isAssetImageLocal(s) ? 'is-local' : 'is-pull-needed'"
                    :title="isAssetImageLocal(s) ? t('episode.asset.pullLocalHint') : t('episode.asset.pullHint')"
                    :disabled="isPullingAsset('scene', s.id)"
                    @click.stop="pullAssetImage('scene', s.id)"
                  >
                    <Loader2 v-if="isPullingAsset('scene', s.id)" :size="11" class="animate-spin" />
                    <CheckCircle2 v-else-if="isAssetImageLocal(s)" :size="11" />
                    <DownloadCloud v-else :size="11" />
                    <template v-if="isAssetImageLocal(s) && !isPullingAsset('scene', s.id)">{{ t('episode.asset.pullLocal') }}</template>
                    <template v-else>{{ t('episode.asset.pull') }}</template>
                  </button>
                </div>
              </div>
            </div>
            </template>
            </template>

            <template v-if="assetCategoryFilter === 'all' || assetCategoryFilter === 'prop'">
            <div class="asset-section-title">
              {{ t('common.prop') }}
              <button class="asset-add-btn" @click="openAssetCreate('prop')"><Plus :size="11" /> {{ t('common.add') }}</button>
            </div>
            <div v-if="propItems.length" class="asset-grid">
              <div
                v-for="p in propItems"
                :key="p.id"
                class="card asset-card asset-click-card prop-card"
                tabindex="0"
                role="button"
                @click="openAssetDetail('prop', p)"
                @keydown.enter.prevent="openAssetDetail('prop', p)"
                @keydown.space.prevent="openAssetDetail('prop', p)"
              >
                <button class="asset-del-btn" :title="t('episode.asset.delProp')" @click.stop="askDeleteAsset('prop', p)"><X :size="11" /></button>
                <div class="asset-cover wide">
                  <img
                    v-if="p.image_url || p.imageUrl"
                    :src="thumbOf(assetImageSrc(p))"
                    class="previewable-image"
                    loading="lazy"
                    @error="thumbFallback($event, assetImageSrc(p))"
                    @click.stop="openImageViewer(assetImageSrc(p), t('episode.asset.propImageTitle', { name: p.name }))"
                  />
                  <div v-else class="asset-cover-empty">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>
                  </div>
                  <span class="asset-cover-badge" :class="(p.image_url || p.imageUrl) ? 'is-ready' : (isPendingPropImage(p.id) ? 'is-pending' : '')">{{ (p.image_url || p.imageUrl) ? t('episode.asset.ready') : (isPendingPropImage(p.id) ? t('episode.asset.generating') : t('episode.asset.todo')) }}</span>
                </div>
                <div class="asset-body">
                  <div class="prop-name-row">
                    <span class="asset-name" :title="p.name">{{ p.name }}</span>
                    <span class="tag">{{ p.type || t('common.prop') }}</span>
                  </div>
                  <div class="asset-meta asset-desc dim" :title="p.description || ''">{{ p.description || t('episode.asset.noDescription') }}</div>
                  <div class="asset-meta asset-final" :class="{ dim: !(p.final_prompt || p.finalPrompt) }" :title="p.final_prompt || p.finalPrompt || ''">
                    <span class="afp-label">{{ t('episode.asset.finalPromptWhiteBg') }}</span>
                    {{ p.final_prompt || p.finalPrompt || t('episode.asset.finalPromptAutoWhiteBg') }}
                  </div>
                </div>
                <div class="asset-foot">
                  <span :class="['dot', (p.image_url || p.imageUrl) && 'ok', isPendingPropImage(p.id) && 'pending']" />
                  <button class="btn btn-sm ml-auto" :title="t('episode.asset.uploadPropImage')" :disabled="isUploadingAsset('prop', p.id)" @click.stop="uploadAssetImage('prop', p.id)">
                    <Loader2 v-if="isUploadingAsset('prop', p.id)" :size="11" class="animate-spin" />
                    <svg v-else width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>
                    {{ t('episode.asset.upload') }}
                  </button>
                  <button class="btn btn-sm" :disabled="isPendingPropImage(p.id)" @click.stop="genPropImg(p.id)">
                    <Loader2 v-if="isPendingPropImage(p.id)" :size="11" class="animate-spin" />
                    {{ (p.image_url || p.imageUrl) ? t('episode.asset.regen') : (isPendingPropImage(p.id) ? t('episode.asset.generating') : t('episode.asset.generate')) }}
                  </button>
                  <button
                    class="btn btn-sm asset-pull-btn"
                    :class="isAssetImageLocal(p) ? 'is-local' : 'is-pull-needed'"
                    :title="isAssetImageLocal(p) ? t('episode.asset.pullLocalHint') : t('episode.asset.pullHint')"
                    :disabled="isPullingAsset('prop', p.id)"
                    @click.stop="pullAssetImage('prop', p.id)"
                  >
                    <Loader2 v-if="isPullingAsset('prop', p.id)" :size="11" class="animate-spin" />
                    <CheckCircle2 v-else-if="isAssetImageLocal(p)" :size="11" />
                    <DownloadCloud v-else :size="11" />
                    <template v-if="isAssetImageLocal(p) && !isPullingAsset('prop', p.id)">{{ t('episode.asset.pullLocal') }}</template>
                    <template v-else>{{ t('episode.asset.pull') }}</template>
                  </button>
                </div>
              </div>
            </div>
            <div v-else class="asset-props-empty">{{ t('episode.asset.propsEmpty') }}</div>
            </template>
            </template>
          </div>

          <!-- Sub: Video Production (Step 3) -->
          <div v-if="prodTab === 'videos'" class="prod-content prod-videos-panel">
            <div class="wizard-step-bar">
              <div class="wizard-step-info">
                <span class="wizard-badge">STEP 03</span>
                <h2 class="wizard-step-title">{{ locale.startsWith('zh') ? '分镜拆解与视频生成' : t('episode.prod.videos') }}</h2>
                <span class="tag mono">{{ t('episode.sb.segmentStat', { n: sbs.length, dur: totalDuration }) }}</span>
                <button type="button" class="btn btn-sm ep-param-pill" :title="t('episode.params.pillHint')" @click="openEpisodeParams">
                  <SlidersHorizontal :size="11" />
                  <span>{{ episodeParamsPillLabel }}</span>
                </button>
                <span class="tag mono" :title="t('episode.vid.aspectRatio')">{{ dramaAspectRatio }}</span>
                <span v-if="rn && (rt === 'storyboard_breaker' || rt === 'storyboard_optimizer') && agentStepLabel" class="tag tag-accent">{{ agentStepLabel }}</span>
              </div>
              <div class="wizard-step-actions">
                <button type="button" class="btn btn-sm script-overview-btn" :disabled="rn" :title="t('episode.sb.scriptOverviewHint')" @click="doBreakdown">
                  <Loader2 v-if="rt === 'storyboard_breaker'" :size="11" class="animate-spin" />
                  <BookOpen v-else :size="11" />
                  {{ t('episode.sb.scriptOverview') }}
                </button>
                <button v-if="epId" class="btn btn-sm" @click="openSnapshots('storyboards')">
                  <History :size="11" />
                  {{ locale.startsWith('zh') ? '分镜快照' : 'Snapshots' }}
                </button>
                <button class="btn btn-sm" :disabled="!sbs.length || rn" :title="sbs.length ? '' : t('episode.sb.optimizeNeedStoryboards')" @click="optimizeStoryboards">
                  <Loader2 v-if="rt === 'storyboard_optimizer'" :size="11" class="animate-spin" />
                  <Sparkles v-else :size="11" />
                  {{ t('episode.sb.optimize') }}
                </button>
                <button class="btn btn-sm" :disabled="rn" @click="doBreakdown">
                  <Loader2 v-if="rt === 'storyboard_breaker'" :size="11" class="animate-spin" />
                  <svg v-else width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
                  {{ sbs.length ? t('episode.sb.rebreak') : t('episode.sb.startBreak') }}
                </button>
                <button v-if="recoverableVideoCount" class="btn btn-sm video-retry-failed" @click="retryFailedVideos">
                  <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/></svg>
                  {{ t('episode.recovery.restoreFailed', { n: recoverableVideoCount }) }}
                </button>
                <span class="asset-bar-divider" />
                <button type="button" class="btn btn-primary btn-sm" :disabled="!sbs.length" @click="goMainStage('export')">
                  {{ locale.startsWith('zh') ? '下一步：合成导出' : t('episode.stage.mergeExport') }}
                  <ArrowRight :size="14" />
                </button>
              </div>
            </div>
            <div v-if="optimizeResult" class="sb-optimize-banner">
              <Sparkles :size="13" />
              <span class="sb-optimize-banner-text">
                {{ t('episode.sb.optimizeDone', { n: optimizeResult.count }) }}
                <template v-if="optimizeResult.summary"> · {{ optimizeResult.summary }}</template>
              </span>
              <button type="button" class="btn btn-sm" @click="openSnapshots('storyboards')">
                <History :size="11" />
                {{ t('episode.sb.optimizeViewSnapshot') }}
              </button>
              <button type="button" class="btn btn-ghost btn-sm" :aria-label="t('common.close')" @click="optimizeResult = null">
                <X :size="12" />
              </button>
            </div>
            <div v-if="!sbs.length" class="step-empty video-task-empty-state">
              <div class="empty-visual">
                <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"><rect x="2" y="2" width="20" height="20" rx="2.5"/><line x1="7" y1="8" x2="7" y2="16"/><line x1="10" y1="8" x2="10" y2="16"/><line x1="13" y1="8" x2="13" y2="16"/></svg>
              </div>
              <div class="empty-title">{{ t('episode.sb.emptyTitle') }}</div>
              <div class="empty-desc">{{ t('episode.sb.emptyDesc') }}</div>
              <div class="locked-config-banner">{{ t('episode.vid.lockedModel') }}{{ effectiveVideoModelLabel }}</div>
              <button class="btn btn-primary" :disabled="rn" @click="doBreakdown">
                <Loader2 v-if="rt === 'storyboard_breaker'" :size="13" class="animate-spin" />
                <svg v-else width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
                {{ t('episode.sb.startBreak') }}
              </button>
            </div>
            <div v-else class="video-task-workbench studio-split-workbench has-player">
              <!-- Left Rail: Compact Batch Shot List + Bound Avatars + Sticky Batch Dock -->
              <aside class="shot-rail-panel">
                <header class="shot-rail-head">
                  <div class="shot-rail-title-row">
                    <div class="shot-rail-title-group">
                      <span class="shot-rail-title">{{ locale.startsWith('zh') ? '分镜' : t('episode.vid.listTitle') }}</span>
                      <span class="shot-rail-meta mono">{{ allVideoTaskRows.length }}·{{ totalDuration }}s</span>
                    </div>
                    <div class="shot-rail-quick-inline">
                      <button type="button" class="shot-inline-link" :class="{ on: selectedVideoSbIds.length === sbs.length && sbs.length > 0 }" @click="toggleSelectAllVideos">
                        {{ selectedVideoSbIds.length === sbs.length && sbs.length > 0 ? (locale.startsWith('zh') ? '全不选' : 'None') : t('episode.sb.selectAll') }}
                      </button>
                      <button type="button" class="shot-inline-link" :disabled="!videoTaskTodoCount" @click="selectMissingVideos">
                        {{ locale.startsWith('zh') ? '未生成' : 'Todo' }}
                      </button>
                      <button v-if="selectedVideoSbIds.length" type="button" class="shot-inline-link is-clear" @click="selectedVideoSbIds = []">
                        {{ t('episode.sb.clear') }}
                      </button>
                    </div>
                  </div>

                  <div class="shot-rail-filters">
                    <button
                      type="button"
                      class="shot-filter-pill"
                      :class="{ on: videoListFilter === '' }"
                      @click="videoListFilter = ''"
                    >
                      {{ locale.startsWith('zh') ? `全 ${allVideoTaskRows.length}` : `All ${allVideoTaskRows.length}` }}
                    </button>
                    <button
                      type="button"
                      class="shot-filter-pill is-todo"
                      :class="{ on: videoListFilter === 'todo' }"
                      @click="toggleVideoFilter('todo')"
                    >
                      {{ locale.startsWith('zh') ? `待 ${videoTaskTodoCount}` : `Todo ${videoTaskTodoCount}` }}
                    </button>
                    <button
                      v-if="pendingVideoIds.length || videoListFilter === 'pending'"
                      type="button"
                      class="shot-filter-pill is-pending"
                      :class="{ on: videoListFilter === 'pending' }"
                      @click="toggleVideoFilter('pending')"
                    >
                      {{ locale.startsWith('zh') ? `中 ${pendingVideoIds.length}` : `Run ${pendingVideoIds.length}` }}
                    </button>
                    <button
                      type="button"
                      class="shot-filter-pill is-done"
                      :class="{ on: videoListFilter === 'done' }"
                      @click="toggleVideoFilter('done')"
                    >
                      {{ locale.startsWith('zh') ? `完 ${videoTaskDoneCount}` : `Done ${videoTaskDoneCount}` }}
                    </button>
                    <button
                      v-if="videoTaskFailedCount || videoListFilter === 'failed'"
                      type="button"
                      class="shot-filter-pill is-failed"
                      :class="{ on: videoListFilter === 'failed' }"
                      @click="toggleVideoFilter('failed')"
                    >
                      {{ locale.startsWith('zh') ? `败 ${videoTaskFailedCount}` : `Fail ${videoTaskFailedCount}` }}
                    </button>
                  </div>
                </header>

                <div ref="timelineTrackEl" class="shot-rail-list">
                  <div
                    v-for="task in videoTaskRows"
                    :key="task.id"
                    :data-shot-id="task.id"
                    :class="['shot-rail-item', 'is-' + videoTaskState(task.storyboard), {
                      active: selectedSb?.id === task.storyboard.id,
                      'is-checked': isVideoSbSelected(task.id),
                      'is-playing': isSequencePlaying && selectedSb?.id === task.storyboard.id,
                    }]"
                    role="button"
                    tabindex="0"
                    @click="onVideoTaskRowClick(task.storyboard)"
                    @keydown.enter.prevent="onVideoTaskRowClick(task.storyboard)"
                    @keydown.space.prevent="onVideoTaskRowClick(task.storyboard)"
                  >
                    <button
                      type="button"
                      class="shot-rail-check"
                      :class="{ on: isVideoSbSelected(task.id) }"
                      :title="isVideoSbSelected(task.id) ? (locale.startsWith('zh') ? '取消勾选' : 'Uncheck') : (locale.startsWith('zh') ? '勾选用于批量生成或批量绑定' : 'Check for batch')"
                      @click.stop="toggleVideoSbSelect(task.id)"
                    >
                      <svg v-if="isVideoSbSelected(task.id)" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
                    </button>

                    <div class="shot-rail-thumb">
                      <video
                        v-if="hasVid(task.storyboard)"
                        :src="videoSourceUrl(getVideoUrl(task.storyboard))"
                        :poster="posterOf('/' + getVideoUrl(task.storyboard)) || undefined"
                        preload="none"
                        playsinline
                        muted
                        tabindex="-1"
                      />
                      <img
                        v-else-if="getStoryboardScene(task.storyboard)?.image_url || getStoryboardScene(task.storyboard)?.imageUrl"
                        :src="thumbOf(assetImageSrc(getStoryboardScene(task.storyboard)))"
                        class="shot-rail-fallback-img"
                        loading="lazy"
                        alt=""
                      />
                      <div v-else class="shot-rail-empty">
                        <Loader2 v-if="videoTaskState(task.storyboard) === 'pending'" :size="12" class="animate-spin" />
                        <Film v-else :size="12" :stroke-width="1.5" />
                      </div>
                      <span v-if="hasVid(task.storyboard)" class="shot-rail-play-badge" aria-hidden="true">
                        <Play :size="7" />
                      </span>
                    </div>

                    <div class="shot-rail-body">
                      <div class="shot-rail-body-top">
                        <strong class="shot-rail-name">{{ locale.startsWith('zh') ? `分镜 ${String(task.index + 1).padStart(2, '0')}` : `#${String(task.index + 1).padStart(2, '0')}` }}</strong>
                        <span class="shot-rail-dur-inline mono">{{ task.duration }}s</span>
                        <span :class="['shot-rail-state', 'is-' + videoTaskState(task.storyboard)]">
                          {{ videoTaskStatusLabel(task.storyboard) }}
                        </span>
                      </div>
                      <div class="shot-rail-body-bottom">
                        <span class="shot-rail-snippet truncate" :title="task.title">{{ cleanShotSnippet(task.title) }}</span>
                        <span
                          v-if="shotBoundAvatars(task.storyboard).length"
                          class="shot-rail-ref-avatars"
                          :title="shotBoundAvatars(task.storyboard).map(a => a.name).join(' · ')"
                        >
                          <span
                            v-for="av in shotBoundAvatars(task.storyboard).slice(0, 3)"
                            :key="av.key"
                            :class="['shot-mini-avatar', 'is-' + av.kind]"
                          >
                            <img v-if="av.imageUrl" :src="thumbOf(assetImageSrc({ imageUrl: av.imageUrl }))" alt="" loading="lazy" />
                            <span v-else>{{ av.short }}</span>
                          </span>
                          <span v-if="shotBoundAvatars(task.storyboard).length > 3" class="shot-mini-avatar-more mono">
                            +{{ shotBoundAvatars(task.storyboard).length - 3 }}
                          </span>
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      class="shot-rail-gen-btn"
                      :title="videoTaskActionLabel(task.storyboard)"
                      :disabled="videoTaskState(task.storyboard) === 'pending'"
                      @click.stop="genVid(task.storyboard)"
                    >
                      <Loader2 v-if="videoTaskState(task.storyboard) === 'pending'" :size="11" class="animate-spin" />
                      <Play v-else :size="10" />
                    </button>
                  </div>

                  <div v-if="!videoTaskRows.length" class="shot-rail-empty-filter">
                    {{ locale.startsWith('zh') ? '当前筛选下暂无分镜' : 'No shots match this filter' }}
                  </div>
                </div>

                <!-- Always-Visible Sticky Batch Action Dock -->
                <footer class="shot-rail-batch-dock">
                  <div class="shot-batch-summary">
                    <span class="shot-batch-summary-text">
                      <template v-if="selectedVideoSbIds.length">
                        {{ locale.startsWith('zh') ? `已选 ${selectedVideoSbIds.length} 镜 · ${batchDockTotalDuration}s` : `${selectedVideoSbIds.length} sel · ${batchDockTotalDuration}s` }}
                      </template>
                      <template v-else-if="batchDockTargets.length">
                        {{ locale.startsWith('zh') ? `待生成 ${batchDockTargets.length} 镜 · ${batchDockTotalDuration}s` : `${batchDockTargets.length} todo · ${batchDockTotalDuration}s` }}
                      </template>
                      <template v-else>
                        {{ locale.startsWith('zh') ? '全部已完成' : 'All done' }}
                      </template>
                    </span>
                    <span v-if="batchDockEstimate" class="nle-cost-tag mono" :title="batchDockEstimate.breakdown">
                      ~{{ batchDockEstimate.label }}
                    </span>
                  </div>
                  <div class="shot-batch-actions">
                    <button
                      type="button"
                      class="btn btn-primary shot-batch-main-btn"
                      :disabled="!batchDockTargets.length"
                      @click="batchVideos"
                    >
                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>
                      <span v-if="selectedVideoSbIds.length">
                        {{ locale.startsWith('zh') ? `生成 (${batchDockTargets.length})` : `Gen (${batchDockTargets.length})` }}
                      </span>
                      <span v-else>
                        {{ locale.startsWith('zh') ? `批量生成 (${batchDockTargets.length})` : `Batch (${batchDockTargets.length})` }}
                      </span>
                    </button>
                    <button
                      type="button"
                      class="btn shot-batch-prompt-btn"
                      :disabled="videoPromptBatch.running || !sbs.length"
                      :title="selectedVideoSbIds.length ? t('episode.sb.promptSelected', { n: selectedVideoSbIds.length }) : t('episode.sb.batchPrompts')"
                      @click="batchVideoPrompts"
                    >
                      <Loader2 v-if="videoPromptBatch.running" :size="11" class="animate-spin" />
                      <span v-if="videoPromptBatch.running">{{ videoPromptBatch.completed }}/{{ videoPromptBatch.total }}</span>
                      <span v-else>{{ locale.startsWith('zh') ? '补词' : 'Prompt' }}</span>
                    </button>
                  </div>
                  <button
                    type="button"
                    class="btn shot-batch-bind-btn"
                    :disabled="!sbs.length || !refBindableAssets.length"
                    @click="openBatchBindModal"
                  >
                    <Link2 :size="12" />
                    <span>
                      {{ selectedVideoSbIds.length
                        ? (locale.startsWith('zh') ? `批量绑定素材 (${selectedVideoSbIds.length} 镜)` : `Batch Bind (${selectedVideoSbIds.length})`)
                        : (locale.startsWith('zh') ? '批量绑定全集素材' : 'Batch Bind Assets') }}
                    </span>
                  </button>
                </footer>
              </aside>

              <!-- Middle Column: Shot Description (Top) + Hero Video Prompt Editor (Main) -->
              <div v-if="selectedSb" class="ws-editor-col">
                <!-- 1. Compact Side-by-Side Shot Description & Atmosphere -->
                <section v-show="!showMonitorGrid" class="ws-card ws-desc-card">
                  <header class="nle-inspector-tabs">
                    <span class="video-inspector-label">{{ t('episode.sb.descSection') }}</span>
                  </header>
                  <div class="ws-desc-body ws-desc-side-by-side">
                    <label class="field ws-desc-field is-main">
                      <span class="field-label">{{ t('episode.sb.descLabel') }}</span>
                      <textarea :value="selectedSb.description || ''" class="textarea ws-desc-textarea" rows="3" @blur="updateField(selectedSb, 'description', $event.target.value)" :placeholder="t('episode.sb.descPlaceholder')" />
                    </label>
                    <label class="field ws-desc-field is-atmo">
                      <span class="field-label">{{ t('episode.sb.atmosphere') }}</span>
                      <textarea :value="selectedSb.atmosphere || ''" class="textarea ws-desc-textarea" rows="3" @blur="updateField(selectedSb, 'atmosphere', $event.target.value)" :placeholder="t('episode.sb.atmospherePlaceholder')" />
                    </label>
                  </div>
                </section>

                <!-- 2. Hero Video Prompt Editor + Integrated Bottom Reference Filmstrip Dock -->
                <section class="ws-card ws-prompt-card">
                  <header class="nle-inspector-tabs">
                    <div class="monitor-switch" role="group" aria-label="分镜工作区">
                      <button type="button" :aria-pressed="showMonitorGrid" @click="viewGrid">九宫格</button>
                      <button type="button" :aria-pressed="!showMonitorGrid" @click="monitorMode = 'prompt'">{{ t('episode.sb.videoPromptSection') }}</button>
                    </div>
                    <span v-if="showMonitorGrid" class="sheet-label">分镜 {{ String(selectedVideoTaskNumber).padStart(2, '0') }} · {{ gridFormat || '16:9' }}</span>
                    <button v-else
                      type="button"
                      class="btn btn-sm"
                      :disabled="videoPromptGeneratingIds.includes(selectedSb?.id) || videoPromptBatch.running"
                      @click="genVideoPrompt(selectedSb)"
                    >
                      <Loader2 v-if="videoPromptGeneratingIds.includes(selectedSb?.id)" :size="11" class="animate-spin" />
                      {{ (selectedSb.video_prompt || selectedSb.videoPrompt) ? t('episode.sb.regenPrompt') : t('episode.sb.aiGenerate') }}
                    </button>
                  </header>

                  <div v-if="showMonitorGrid" class="sheet-stage">
                    <a v-if="monitorGridUrl" :key="monitorGridUrl" class="storyboard-grid-preview" :href="monitorGridUrl" target="_blank" rel="noopener noreferrer">
                      <img v-if="!gridLoadFailed" :src="monitorGridUrl" :alt="'九宫格 · 分镜 ' + selectedVideoTaskNumber"
                        @load="readGridSize" @error="gridLoadFailed = true" />
                      <span v-else>图片加载失败，点击查看原图</span>
                    </a>
                    <span v-else>{{ gridBusy.includes(selectedSb.id) ? '正在生成九宫格…' : '本分镜暂无九宫格' }}</span>
                  </div>
                  <div v-show="!showMonitorGrid"
                    :class="['nle-inspector-pane nle-prompt-pane', { 'is-drag-over': isPromptDragOver }]"
                    @dragover.prevent="onPromptDragOver"
                    @dragleave="onPromptDragLeave"
                    @drop.prevent="onPromptDrop"
                  >
                    <MentionTextarea
                      ref="promptTextareaRef"
                      :model-value="selectedSb.video_prompt || selectedSb.videoPrompt || ''"
                      :options="mentionOptions"
                      :rows="8"
                      input-class="textarea video-inspector-prompt"
                      :placeholder="t('episode.inspector.videoPromptPlaceholder')"
                      @commit="v => updateField(selectedSb, 'video_prompt', v)"
                      @pick="onPromptMentionPick"
                    />
                  </div>

                  <div v-if="selectedSb" class="grid-tools">
                    <button class="btn btn-sm" type="button" @click="directionDialog.showModal()">九格与衔接设置</button>
                    <dialog ref="directionDialog" class="production-dialog direction-dialog">
                      <h2>分镜 {{ selectedVideoTaskNumber }} · 九格与衔接</h2>
                      <p>九格画面按从左到右、从上到下排列。留空时使用本段画面描述和视频提示词。</p>
                      <textarea class="textarea" rows="8" :value="selectedSb.image_prompt || ''" placeholder="九个关键瞬间" @change="updateField(selectedSb,'image_prompt',$event.target.value)" />
                      <p>写明上一段的动作落点、光向和持物变化。出现时间跳切时，写上「时间跳切」以停用自动尾帧接续。</p>
                      <textarea class="textarea" rows="3" :value="selectedSb.result || ''" placeholder="衔接与结尾" @change="updateField(selectedSb,'result',$event.target.value)" />
                      <footer><span>修改后不会自动重绘</span><button class="btn btn-sm" @click="directionDialog.close()">关闭</button></footer>
                    </dialog>
                    <button class="btn btn-sm" :disabled="gridBusy.includes(selectedSb.id)" @click="generateGrid(selectedSb)">
                      {{ gridBusy.includes(selectedSb.id) ? '九宫格生成中…' : gridPath(selectedSb) ? '重新生成九宫格' : '生成九宫格' }}
                    </button>
                    <template v-if="gridPath(selectedSb)">
                      <a :href="videoSourceUrl(gridPath(selectedSb))" target="_blank" rel="noopener">查看大图 ↗</a>
                      <label><input v-model="gridChoices[selectedSb.id]" type="checkbox" /> 只用九宫格作视频参考</label>
                    </template>
                    <label v-if="canContinueShot(selectedSb)" title="模型支持首帧时用上一段末帧起拍，否则作为参考图">
                      <input v-model="continueShots[selectedSb.id]" type="checkbox" /> 接续上一段尾帧
                    </label>
                  </div>
                  <!-- Integrated Reference Filmstrip Dock (Prompt Input Attachments) -->
                  <div class="prompt-ref-dock">
                    <div class="prompt-ref-dock-head">
                      <div class="prompt-ref-dock-title">
                        <span class="prompt-ref-dock-label">{{ t('episode.ref.title') }}</span>
                        <span
                          class="tag mono prompt-ref-count-tag"
                          :title="locale.startsWith('zh')
                            ? `已绑定 ${boundRefSlots.length} 项（本集共 ${refBindableAssets.length} 个素材，当前模型上限 ${refImageLimit} 张图）`
                            : `${boundRefSlots.length} bound (${refBindableAssets.length} assets, max ${refImageLimit})`"
                        >
                          {{ boundRefSlots.length }}/{{ refImageLimit }}
                        </span>
                        <span v-if="boundRefSlots.length" class="prompt-ref-dock-hint">
                          {{ locale.startsWith('zh') ? '点 @ 或拖入上方插入引用' : 'Click @ or drag into prompt' }}
                        </span>
                      </div>

                      <div class="prompt-ref-dock-actions">
                        <button
                          v-if="unboundMentionedAssets.length"
                          type="button"
                          class="btn btn-sm ref-sync-btn"
                          :title="locale.startsWith('zh') ? '将提示词/描述中提及的未绑定素材一键绑定到本镜' : 'Bind mentioned assets from prompt'"
                          @click="syncAllMentionedAssets"
                        >
                          <Sparkles :size="11" />
                          {{ locale.startsWith('zh') ? `同步提及 (${unboundMentionedAssets.length})` : `Sync (${unboundMentionedAssets.length})` }}
                        </button>
                        <button
                          type="button"
                          class="btn btn-sm prompt-ref-picker-trigger"
                          :disabled="!refBindableAssets.length"
                          @click="openRefPickerModal"
                        >
                          <Plus :size="12" />
                          {{ locale.startsWith('zh') ? '选择素材' : 'Select Assets' }}
                        </button>
                      </div>
                    </div>

                    <div v-if="boundRefSlots.length || unboundMentionedAssets.length" class="prompt-ref-strip">
                      <!-- Bound Active Reference Visual Cards -->
                      <div
                        v-for="slot in boundRefSlots"
                        :key="slot.key"
                        :class="['prompt-ref-card', 'is-' + slot.kind, { 'is-not-ready': !slot.ready }]"
                        draggable="true"
                        @dragstart="onRefCardDragStart($event, slot)"
                      >
                        <div class="prompt-ref-media">
                          <button
                            type="button"
                            class="prompt-ref-thumb-btn"
                            :disabled="!slot.ready"
                            :aria-label="`${locale.startsWith('zh') ? '查看大图' : 'Preview'} · ${slot.name}`"
                            @click.stop="slot.ready && openImageViewer(assetImageSrc({ imageUrl: slot.imageUrl }), `${slot.name} ${slot.typeLabel}`)"
                          >
                            <img
                              v-if="slot.ready"
                              :src="thumbOf(assetImageSrc({ imageUrl: slot.imageUrl }))"
                              :alt="slot.displayName"
                              loading="lazy"
                              @error="thumbFallback($event, assetImageSrc({ imageUrl: slot.imageUrl }))"
                            />
                            <div v-else class="prompt-ref-thumb-empty">
                              <span>{{ slot.short }}</span>
                            </div>
                          </button>

                          <span
                            :class="['prompt-ref-order', 'mono', 'is-' + slot.kind, { 'is-pending': !slot.ready }]"
                            :title="slot.ready ? (locale.startsWith('zh') ? `生成时对应 @图片${slot.refOrder}` : `Ref #${slot.refOrder}`) : t('episode.ref.notReady')"
                          >
                            {{ slot.ready && slot.refOrder ? `图${slot.refOrder}` : '待图' }}
                          </span>

                          <button
                            type="button"
                            class="prompt-ref-del-btn"
                            :title="t('episode.ref.clickRemove')"
                            @click.stop="toggleShotBind(selectedSb, slot)"
                          >
                            <X :size="11" />
                          </button>
                        </div>

                        <div class="prompt-ref-foot">
                          <div class="prompt-ref-name-row">
                            <span class="prompt-ref-name truncate" :title="slot.name">{{ slot.displayName }}</span>
                            <button
                              type="button"
                              class="prompt-ref-at-btn"
                              :title="locale.startsWith('zh') ? `插入 @${slot.mentionValue} 到视频提示词` : `Insert @${slot.mentionValue}`"
                              @click.stop="insertAssetMention(slot)"
                            >
                              <AtSign :size="11" />
                            </button>
                          </div>

                          <select
                            v-if="slot.kind === 'character' && slot.stylings?.length"
                            class="storyboard-styling-select prompt-ref-styling-select"
                            :title="t('episode.styling.shotSelectTitle')"
                            :value="slot.selectedStylingId ? String(slot.selectedStylingId) : ''"
                            @click.stop
                            @change="changeShotCharacterStyling(selectedSb, slot.id, $event.target.value)"
                          >
                            <option value="">{{ t('episode.styling.defaultTab') }}</option>
                            <option v-for="st in slot.stylings" :key="st.id" :value="String(st.id)">
                              {{ st.name }}{{ (st.image_url || st.imageUrl) ? '' : ` (${t('episode.styling.pendingShort')})` }}
                            </option>
                          </select>
                          <button
                            v-else-if="!slot.ready"
                            type="button"
                            class="storyboard-ref-goto prompt-ref-goto-btn"
                            @click.stop="gotoGenerateRefAsset(slot)"
                          >
                            {{ t('episode.ref.gotoGenerate') }}
                          </button>
                        </div>
                      </div>

                      <!-- Unbound Mentioned Smart Suggestion Cards -->
                      <button
                        v-for="asset in unboundMentionedAssets"
                        :key="'suggest-' + asset.key"
                        type="button"
                        class="prompt-ref-card is-suggestion"
                        :title="locale.startsWith('zh') ? `提示词已提及「${asset.displayName}」，点击一键绑定` : `Click to bind ${asset.displayName}`"
                        @click="bindAssetOnShot(selectedSb, asset)"
                      >
                        <div class="prompt-ref-media">
                          <img
                            v-if="asset.ready"
                            :src="thumbOf(assetImageSrc({ imageUrl: asset.imageUrl }))"
                            :alt="asset.displayName"
                            class="prompt-ref-suggest-img"
                            loading="lazy"
                            @error="thumbFallback($event, assetImageSrc({ imageUrl: asset.imageUrl }))"
                          />
                          <div v-else class="prompt-ref-thumb-empty">
                            <span>{{ asset.short }}</span>
                          </div>
                          <span class="prompt-ref-order is-suggest">{{ locale.startsWith('zh') ? '提及未绑' : 'Unbound' }}</span>
                        </div>
                        <div class="prompt-ref-foot">
                          <div class="prompt-ref-name-row">
                            <span class="prompt-ref-name truncate" :title="asset.name">{{ asset.displayName }}</span>
                            <span class="prompt-ref-bind-pill">
                              <Plus :size="10" />
                            </span>
                          </div>
                        </div>
                      </button>

                      <!-- Quick Add Visual Card -->
                      <button
                        v-if="refBindableAssets.length"
                        type="button"
                        class="prompt-ref-add-slot"
                        :title="locale.startsWith('zh') ? '打开可视化选材面板' : 'Open visual asset picker'"
                        @click="openRefPickerModal"
                      >
                        <Plus :size="16" />
                        <span>{{ locale.startsWith('zh') ? '添加素材' : 'Add' }}</span>
                      </button>
                    </div>

                    <!-- Empty State Banner -->
                    <div v-else class="prompt-ref-empty-banner">
                      <span class="prompt-ref-empty-text">
                        {{ refBindableAssets.length
                          ? (locale.startsWith('zh') ? '暂未绑定参考图 · 选择角色 / 场景 / 道具，或在上方输入 @ 自动关联' : 'No references bound · Pick assets or type @ in prompt')
                          : t('episode.ref.empty') }}
                      </span>
                      <button
                        v-if="refBindableAssets.length"
                        type="button"
                        class="btn btn-sm"
                        @click="openRefPickerModal"
                      >
                        <Plus :size="11" />
                        {{ locale.startsWith('zh') ? '去选材' : 'Pick Assets' }}
                      </button>
                    </div>
                  </div>
                </section>
              </div>

              <!-- Right Column: Compact Unified Player+Generate (Top) + Reference Assets (Bottom, zero dead space) -->
              <div v-if="selectedSb" class="ws-output-col" :class="{ 'is-portrait': monitorAspectRatio < 1 }">
                <section class="ws-card ws-video-card">
                  <header class="nle-monitor-head">
                    <div class="video-player-head-info">
                      <span class="video-shot-slate">#{{ String(selectedVideoTaskNumber).padStart(2, '0') }}</span>
                      <div class="video-player-title">{{ t('episode.vid.playerTitle', { n: String(selectedVideoTaskNumber).padStart(2, '0') }) }}</div>
                      <span :class="['video-task-status', 'is-' + videoTaskState(selectedSb)]">
                        <span :class="['dot', videoTaskState(selectedSb) === 'done' && 'ok', videoTaskState(selectedSb) === 'pending' && 'pending']" />
                        {{ videoTaskStatusLabel(selectedSb) }}
                      </span>
                      <span v-if="selectedSb.duration" class="video-player-sub mono">{{ selectedSb.duration }}s</span>
                      <span v-if="isSequencePlaying" class="nle-playing-pill">
                        <span class="dot ok" />
                        {{ locale.startsWith('zh') ? '连播中' : 'Playing' }}
                      </span>
                    </div>
                    <div v-if="playerVideoUrl" class="video-player-head-actions">
                      <button
                        v-if="previewVideoUrl && !playerIsRemote"
                        class="btn btn-sm btn-primary"
                        @click="setAsMainVideo"
                      >
                        {{ t('episode.vid.setMain') }}
                      </button>
                      <button
                        v-if="playerVideoUrl && !playerIsRemote"
                        type="button"
                        class="btn btn-sm"
                        @click="previewShot = selectedSb"
                      >
                        <Maximize2 :size="12" />
                        {{ locale.startsWith('zh') ? '全屏' : t('common.preview') }}
                      </button>
                      <a
                        v-if="playerVideoUrl"
                        :href="playerVideoUrl"
                        :target="playerIsRemote ? '_blank' : undefined"
                        rel="noopener noreferrer"
                        download
                        class="btn btn-sm"
                      >
                        <Download :size="12" />
                        {{ t('common.download') }}
                      </a>
                    </div>
                  </header>

                  <div :class="['ws-video-stage', { 'is-empty': !playerVideoUrl }]" :style="{ '--ws-video-ratio': monitorAspectRatio }">
                    <video
                      v-if="playerVideoUrl"
                      ref="monitorVideoEl"
                      :key="playerVideoUrl"
                      :src="playerVideoUrl"
                      :poster="playerIsRemote ? undefined : posterOf(playerVideoUrl) || undefined"
                      @loadedmetadata="updateMonitorAspectRatio"
                      @resize="updateMonitorAspectRatio"
                      @error="playerLoadFailed = true"
                      @ended="onMonitorVideoEnded"
                      controls
                      preload="metadata"
                      playsinline
                      class="nle-monitor-video"
                    />
                    <div v-else class="nle-monitor-empty">
                      <div class="nle-monitor-empty-icon">
                        <Loader2 v-if="videoTaskState(selectedSb) === 'pending'" :size="20" class="animate-spin" />
                        <Film v-else :size="20" :stroke-width="1.5" />
                      </div>
                      <div class="nle-monitor-empty-title">
                        {{ videoAwaitingDelivery(selectedSb) ? t('episode.recovery.awaitingDelivery') : videoTaskState(selectedSb) === 'pending' ? t('episode.vid.emptyGenerating') : t('episode.vid.emptyNoVideo') }}
                      </div>
                      <div class="nle-monitor-empty-desc">
                        {{ videoAwaitingDelivery(selectedSb) || canRecoverVideo(selectedSb?.id) ? t('episode.recovery.restoreHint') : videoTaskState(selectedSb) === 'pending' ? t('episode.vid.emptyGeneratingDesc') : t('episode.vid.emptyNoVideoDesc') }}
                      </div>
                      <div v-if="videoTaskState(selectedSb) === 'failed' && videoFailMessage(selectedSb.id)" class="nle-monitor-error">
                        <div class="nle-monitor-error-summary">{{ videoErrorLabel(selectedSb.id, videoFailMessage(selectedSb.id)) }}</div>
                        <div
                          v-if="videoErrorDetail(videoFailMessage(selectedSb.id))"
                          class="nle-monitor-error-detail mono"
                        >
                          {{ videoErrorDetail(videoFailMessage(selectedSb.id)) }}
                        </div>
                        <div v-if="videoErrorHint(videoFailMessage(selectedSb.id))" class="video-task-error-hint">
                          {{ videoErrorHint(videoFailMessage(selectedSb.id)) }}
                        </div>
                        <div class="nle-monitor-error-actions">
                          <button v-if="canRecoverVideo(selectedSb.id)" class="btn btn-sm btn-primary" @click="recoverVideo(selectedSb)">{{ t('episode.recovery.restore') }}</button>
                          <button class="btn btn-sm" @click="genVid(selectedSb, { forceNew: true })">{{ t('episode.recovery.newGeneration') }}</button>
                          <button class="btn btn-sm" @click="copyVideoDiagnostics(selectedSb.id)">{{ t('episode.recovery.diagnostics') }}</button>
                        </div>
                      </div>
                    </div>
                  </div>

                  <div v-if="playerIsRemote" class="video-remote-source">
                    <span>{{ t('episode.recovery.remotePreview') }}</span>
                    <a :href="playerVideoUrl" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">{{ playerVideoUrl }}</a>
                    <span v-if="playerLoadFailed">{{ t('episode.recovery.remoteUnavailable') }}</span>
                    <button v-if="!previewVideoUrl && canRecoverVideo(selectedSb?.id)" class="btn btn-sm" @click="recoverVideo(selectedSb)">{{ t('episode.recovery.restoreDownload') }}</button>
                  </div>

                  <!-- Compact Transport Controls -->
                  <div class="nle-transport-bar">
                    <div class="nle-transport-controls">
                      <button
                        type="button"
                        class="btn btn-ghost btn-icon btn-sm"
                        :disabled="selectedVideoTaskNumber <= 1"
                        :title="locale.startsWith('zh') ? '上一镜' : 'Previous shot'"
                        @click="selectAdjacentShot(-1)"
                      >
                        <SkipBack :size="13" />
                      </button>
                      <button
                        type="button"
                        :class="['btn btn-sm nle-seq-btn', { 'btn-primary': isSequencePlaying }]"
                        :disabled="!playableShots.length"
                        @click="toggleSequencePlay"
                      >
                        <Square v-if="isSequencePlaying" :size="10" />
                        <Play v-else :size="11" />
                        <span>
                          {{ isSequencePlaying
                            ? (locale.startsWith('zh') ? '停止' : 'Stop')
                            : (locale.startsWith('zh') ? `连播 (${playableShots.length})` : `Play (${playableShots.length})`) }}
                        </span>
                      </button>
                      <button
                        type="button"
                        class="btn btn-ghost btn-icon btn-sm"
                        :disabled="selectedVideoTaskNumber >= videoTaskRows.length"
                        :title="locale.startsWith('zh') ? '下一镜' : 'Next shot'"
                        @click="selectAdjacentShot(1)"
                      >
                        <SkipForward :size="13" />
                      </button>
                    </div>

                    <span class="nle-transport-index mono">
                      {{ String(selectedVideoTaskNumber).padStart(2, '0') }} / {{ String(videoTaskRows.length).padStart(2, '0') }}
                    </span>
                  </div>

                  <!-- Integrated Generate Footer inside Player Card -->
                  <footer class="ws-player-gen-foot">
                    <div class="ws-gen-meta-row">
                      <div class="ws-gen-model-info" :title="t('episode.inspector.effective', { model: effectiveVideoModelLabel || t('episode.vid.defaultModel'), res: episodeResolutionShort, dur: effectiveVideoDuration })">
                        <span class="ws-gen-model-val mono">{{ effectiveVideoModelLabel || t('episode.vid.defaultModel') }} · {{ episodeResolutionShort }}</span>
                      </div>
                      <span v-if="selectedVideoEstimate" class="nle-cost-tag mono" :title="selectedVideoEstimate.breakdown">
                        ~{{ selectedVideoEstimate.label }}
                      </span>
                    </div>

                    <div class="ws-gen-action-row">
                      <div v-if="episodeDurationLocked" class="video-duration-pill is-locked" role="button" tabindex="0" :title="t('episode.params.lockedHint')" @click="openEpisodeParams" @keydown.enter="openEpisodeParams">
                        <span class="video-param-name">{{ t('episode.inspector.duration') }}</span>
                        <span class="video-param-locked mono">{{ selectedSb.duration || episodeSegmentDuration }}s · {{ t('episode.params.lockedBadge') }}</span>
                        <Lock :size="11" />
                      </div>
                      <div v-else class="video-duration-pill" :title="t('episode.inspector.durationHint')">
                        <span class="video-param-name">{{ t('episode.inspector.duration') }}</span>
                        <input
                          :value="selectedSb.duration || 10"
                          type="number"
                          :min="minVideoDuration"
                          :max="maxVideoDuration"
                          class="input video-duration-input"
                          @change="onVideoDurationChange"
                        />
                        <span class="video-param-unit">{{ durationUnitLabel }}</span>
                      </div>

                      <button
                        class="btn btn-primary ws-gen-primary-btn"
                        :disabled="videoTaskState(selectedSb) === 'pending'"
                        @click="genVid(selectedSb)"
                      >
                        <Loader2 v-if="videoTaskState(selectedSb) === 'pending'" :size="13" class="animate-spin" />
                        <svg v-else width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round"><polygon points="23 7 16 12 23 17 23 7"/><rect x="1" y="5" width="15" height="14" rx="2" ry="2"/></svg>
                        {{ videoTaskActionLabel(selectedSb) }}
                      </button>
                    </div>
                    <div v-if="selectedVideoSplitHint" class="video-split-hint" :class="{ 'is-warn': selectedVideoSplitHint.warn }">
                      <span>{{ selectedVideoSplitHint.text }}</span>
                    </div>
                  </footer>
                </section>

                <!-- Right Column Bottom: Focused Video Takes Bin -->
                <ShotTakesPanel
                  :shot="selectedSb"
                  :takes="sbVideoHistory"
                  :current-video-url="getVideoUrl(selectedSb) || ''"
                  :preview-video-url="previewVideoUrl"
                  :shot-state="videoTaskState(selectedSb)"
                  :fail-message="videoFailMessage(selectedSb.id) ? videoErrorLabel(selectedSb.id, videoFailMessage(selectedSb.id)) : ''"
                  :can-recover="canRecoverVideo(selectedSb.id)"
                  :aspect-ratio="dramaAspectRatio"
                  :resolution-short="episodeResolutionShort"
                  :format-history-time="formatHistoryTime"
                  @preview-take="previewHistoryVideo"
                  @use-take="setHistoryTakeAsMain"
                  @delete-take="removeHistoryVideo"
                  @recover="recoverVideo(selectedSb)"
                  @copy-diagnostics="copyVideoDiagnostics(selectedSb.id)"
                />
              </div>
            </div>
          </div>

          <!-- Production Navigator -->
        </template>
      </div>

      <StageExportPanel
        v-else
        :episode-id="epId"
        :sbs="sbs"
        :export-merges="exportMerges"
        :export-done="exportDone"
        :shot-vid-count="shotVidCount"
        :export-ready-ids="exportReadyIds"
        :export-selected-ready-ids="exportSelectedReadyIds"
        v-model:burn-subtitles="burnSubtitlesOnMerge"
        :format-history-time="formatHistoryTime"
        @goto-script="panel = 'script'"
        @prev-step="goMainStage('videos')"
        @toggle-done="toggleExportDone"
        @refresh-merges="loadExportMerges"
        @open-merge-preview="m => (activeMerge = m)"
        @toggle-select-all="toggleSelectAllExport"
        @toggle-shot="toggleExportSelect"
        @preview-shot="sb => (previewShot = sb)"
        @merge="doMerge"
      />

      <EpisodeTaskDrawer
        :open="taskDrawer"
        :rows="genTaskRows"
        :active-count="genTaskActiveCount"
        :done-count="genTaskDoneCount"
        :failed-count="genTaskFailedCount"
        :firemux-cost-summary="firemuxCostSummary"
        @close="closeTaskDrawer"
        @refresh="loadGenTasks"
        @open-image="openImageViewer"
        @recover="recoverTask"
        @diagnostics="copyTaskDiagnostics"
        @delete="askDeleteTask"
      />

      <EpisodeAssetDetailModal
        :asset-detail="assetDetail"
        :asset-detail-draft="assetDetailDraft"
        :asset-prompt-draft="assetPromptDraft"
        :asset-final-prompt="assetFinalPrompt"
        :active-styling-id="activeStylingId"
        :pending-styling-ids="pendingStylingImageIds"
        :creating-styling="creatingStyling"
        :is-generating-prompt="isCurrentDetailGeneratingPrompt"
        :is-image-pending="isCurrentDetailImagePending"
        :is-uploading="isCurrentDetailUploading"
        :is-pulling="isCurrentDetailPulling"
        :saving="savingAssetDetail"
        @close="closeAssetDetail"
        @open-image="openImageViewer"
        @voice-updated="updateCharacterVoice"
        @select-styling="selectCharacterStylingTab"
        @create-styling="createCharacterStyling"
        @delete-styling="askDeleteCharacterStyling"
        @generate-prompt="genAssetFinalPrompt"
        @copy-prompt="copyAssetFinalPrompt"
        @prompt-input="onAssetPromptInput"
        @delete-asset="askDeleteAsset(assetDetail.type, assetDetail.item)"
        @upload-image="triggerAssetDetailUploadImage"
        @pull-image="triggerAssetDetailPullImage"
        @generate-image="triggerAssetDetailGenImage"
        @save="saveAssetDetail"
      />

      <EpisodeDialogs
        :image-viewer="imageViewer"
        :preview-shot="previewShot"
        :shot-number="shotNumberOf(previewShot)"
        :active-merge="activeMerge"
        :asset-create="assetCreate"
        :asset-create-draft="assetCreateDraft"
        :asset-create-type-label="assetCreateTypeLabel"
        :batch-video-confirm="batchVideoConfirm"
        :batch-video-total-duration="batchVideoTotalDuration"
        :batch-video-estimate="batchVideoEstimate"
        :batch-video-split-summary="batchVideoSplitSummary"
        :effective-video-model-label="effectiveVideoModelLabel"
        :episode-resolution-label="episodeResolutionLabel"
        :format-history-time="formatHistoryTime"
        @close-image="closeImageViewer"
        @close-shot-preview="previewShot = null"
        @close-merge-preview="activeMerge = null"
        @close-asset-create="assetCreate.open = false"
        @save-asset-create="saveAssetCreate"
        @close-batch-confirm="batchVideoConfirm.open = false"
        @confirm-batch-videos="confirmBatchVideos"
      />

      <ConfirmDialog
        :open="assetDelete.open"
        :title="t('episode.delete.title', { type: assetDeleteTypeLabel })"
        :message="assetDeleteHasImage
          ? t('episode.delete.choiceMessage', { type: assetDeleteTypeLabel })
          : t('episode.delete.message', { type: assetDeleteTypeLabel, name: assetDeleteName })"
        :confirm-text="assetDeleteHasImage ? t('episode.delete.deleteAsset', { type: assetDeleteTypeLabel }) : ''"
        :secondary-text="assetDeleteHasImage ? t('episode.delete.deleteImage') : ''"
        :loading="assetDelete.loading"
        :secondary-loading="assetDelete.imageLoading"
        elevated
        @secondary="deleteAssetImage"
        @confirm="confirmDeleteAsset"
        @cancel="assetDelete.open = false"
      />
      <ConfirmDialog
        :open="taskDelete.open"
        :title="t('episode.tasks.deleteConfirmTitle')"
        :message="t('episode.tasks.deleteConfirmMessage', { target: taskDelete.row?.targetLabel || '', id: taskDelete.row?.id || '' })"
        :confirm-text="t('episode.tasks.deleteConfirmBtn')"
        :loading="taskDelete.loading"
        elevated
        @confirm="confirmDeleteTask"
        @cancel="taskDelete.open = false"
      />
      <div v-if="episodeParamsDialog.open" class="overlay" @click.self="closeEpisodeParams">
        <div class="dialog ep-params-dialog">
          <header class="dialog-head">
            <h2 class="dialog-title">{{ t('episode.params.title') }}</h2>
            <button class="btn btn-ghost btn-icon" @click="closeEpisodeParams">
              <X :size="14" />
            </button>
          </header>
          <div class="dialog-body">
            <PacingPresets :seconds="episodeParamsDialog.segmentDuration" :words="rawLen"
              :count="episodeParamsDialog.countMode === 'fixed' ? episodeParamsDialog.storyboardCount : null"
              @apply="d => Object.assign(episodeParamsDialog, {segmentDuration: d, countMode: 'fixed', storyboardCount: 90 / d})" />
            <label class="field">
              <span class="field-label">{{ t('episode.params.segmentDuration') }}</span>
              <BaseSelect v-model="episodeParamsDialog.segmentDuration" :options="episodeParamsDurationOptions" :placeholder="t('episode.params.segmentDurationPlaceholder')" />
              <span class="field-hint">{{ t('episode.params.segmentDurationHint') }}</span>
            </label>
            <label class="field">
              <span class="field-label">{{ t('episode.params.storyboardCount') }}</span>
              <BaseSelect v-model="episodeParamsDialog.countMode" :options="episodeParamsCountModeOptions" :placeholder="t('episode.params.storyboardCountPlaceholder')" />
              <input
                v-if="episodeParamsDialog.countMode === 'fixed'"
                v-model="episodeParamsDialog.storyboardCount"
                class="input ep-count-input"
                type="number"
                min="1"
                max="99"
                step="1"
                :placeholder="t('episode.params.countInputPlaceholder')"
              />
              <span class="field-hint">{{ episodeParamsDialog.countMode === 'fixed' ? t('episode.params.countInputHint') : t('episode.params.storyboardCountHint') }}</span>
            </label>
            <p class="ep-params-note">{{ t('episode.params.applyNote') }}</p>
          </div>
          <footer class="dialog-foot">
            <button class="btn" @click="closeEpisodeParams">{{ t('common.cancel') }}</button>
            <button class="btn btn-primary" :disabled="episodeParamsDialog.saving || !episodeParamsValid" @click="saveEpisodeParams">
              {{ episodeParamsDialog.saving ? t('episode.params.saving') : t('episode.params.save') }}
            </button>
          </footer>
        </div>
      </div>

      <EpisodeSnapshotModal
        :open="snapshotModal.open"
        :episode-id="epId"
        :type="snapshotModal.type"
        @close="snapshotModal.open = false"
        @restored="onSnapshotRestored"
      />

      <EpisodeRefPickerModal
        :open="refPickerOpen"
        :shot-number="selectedVideoTaskNumber"
        :assets="refBindableAssets"
        :bound-slots="boundRefSlots"
        :unbound-mentioned="unboundMentionedAssets"
        :ref-limit="refImageLimit"
        :selected-batch-count="selectedVideoSbIds.length"
        @close="refPickerOpen = false"
        @toggle="asset => toggleShotBind(selectedSb, asset)"
        @bind="asset => bindAssetOnShot(selectedSb, asset)"
        @sync-mentioned="syncAllMentionedAssets"
        @clear-all="clearShotBindings"
        @change-styling="({ charId, stylingId }) => changeShotCharacterStyling(selectedSb, charId, stylingId)"
        @preview="({ src, title }) => openImageViewer(src, title)"
        @goto-generate="asset => { refPickerOpen = false; gotoGenerateRefAsset(asset) }"
        @insert-mention="asset => { insertAssetMention(asset); toast.success(locale.startsWith('zh') ? `已插入 @${asset.mentionValue}` : `Inserted @${asset.mentionValue}`) }"
        @open-batch-bind="openBatchBindFromPicker"
      />

      <!-- Batch Bind Reference Assets Modal -->
      <div v-if="batchBind.open" class="modal-overlay" @click.self="batchBind.open = false">
        <div class="modal-dialog batch-bind-dialog">
          <div class="modal-head">
            <div>
              <div class="modal-title">{{ locale.startsWith('zh') ? '批量绑定参考素材' : 'Batch Bind Reference Assets' }}</div>
              <div class="modal-sub">
                {{ locale.startsWith('zh')
                  ? `将应用到 ${batchBindTargetSbs.length} 个分镜（${batchBindSummaryLabel}）`
                  : `Applies to ${batchBindTargetSbs.length} shot(s)` }}
              </div>
            </div>
            <button type="button" class="btn btn-ghost btn-icon btn-sm" @click="batchBind.open = false">
              <X :size="15" />
            </button>
          </div>

          <div class="modal-body batch-bind-body">
            <!-- Scene: single choice (keep / clear / set specific scene) -->
            <div v-if="scenes.length" class="batch-bind-section">
              <div class="batch-bind-label">
                <span>{{ t('common.scene') }}</span>
                <span class="batch-bind-hint">{{ locale.startsWith('zh') ? '单选统一设置' : 'Set scene' }}</span>
              </div>
              <div class="ref-capsule-wrap">
                <button
                  type="button"
                  :class="['ref-capsule-btn', { bound: batchBind.sceneMode === 'keep' }]"
                  @click="batchBind.sceneMode = 'keep'; batchBind.sceneId = null"
                >
                  {{ locale.startsWith('zh') ? '保持不变' : 'Keep' }}
                </button>
                <button
                  type="button"
                  :class="['ref-capsule-btn is-danger-opt', { bound: batchBind.sceneMode === 'clear' }]"
                  @click="batchBind.sceneMode = 'clear'; batchBind.sceneId = null"
                >
                  {{ locale.startsWith('zh') ? '清空场景' : 'Clear' }}
                </button>
                <button
                  v-for="sc in scenes"
                  :key="sc.id"
                  type="button"
                  :class="['ref-capsule-btn is-scene', { bound: batchBind.sceneMode === 'set' && batchBind.sceneId === sc.id }]"
                  @click="batchBind.sceneMode = 'set'; batchBind.sceneId = sc.id"
                >
                  <span class="ref-capsule-avatar">
                    <img v-if="sc.image_url || sc.imageUrl" :src="thumbOf(assetImageSrc(sc))" alt="" />
                    <span v-else>{{ t('episode.ref.shortScene') }}</span>
                  </span>
                  <span class="ref-capsule-name">{{ sc.location }}</span>
                  <Check v-if="batchBind.sceneMode === 'set' && batchBind.sceneId === sc.id" :size="10" />
                </button>
              </div>
            </div>

            <!-- Characters: 3-state (keep -> add -> remove) -->
            <div v-if="visualChars.length" class="batch-bind-section">
              <div class="batch-bind-label">
                <span>{{ t('common.role') }}</span>
                <span class="batch-bind-hint">{{ locale.startsWith('zh') ? '点击循环：不变 → +追加 → -移除' : 'Click: keep → +add → -remove' }}</span>
              </div>
              <div class="ref-capsule-wrap">
                <button
                  v-for="ch in visualChars"
                  :key="ch.id"
                  type="button"
                  :class="['ref-capsule-btn is-character', {
                    'is-batch-add': batchBind.charOps[ch.id] === 'add',
                    'is-batch-rem': batchBind.charOps[ch.id] === 'remove',
                  }]"
                  @click="cycleBatchBindOp('charOps', ch.id)"
                >
                  <span class="ref-capsule-avatar">
                    <img v-if="ch.image_url || ch.imageUrl" :src="thumbOf(assetImageSrc(ch))" alt="" />
                    <span v-else>{{ t('episode.ref.shortChar') }}</span>
                  </span>
                  <span class="ref-capsule-name">{{ ch.name }}</span>
                  <span v-if="batchBind.charOps[ch.id] === 'add'" class="batch-op-badge is-add">+</span>
                  <span v-else-if="batchBind.charOps[ch.id] === 'remove'" class="batch-op-badge is-rem">−</span>
                </button>
              </div>
            </div>

            <!-- Props: 3-state (keep -> add -> remove) -->
            <div v-if="propItems.length" class="batch-bind-section">
              <div class="batch-bind-label">
                <span>{{ t('common.prop') }}</span>
                <span class="batch-bind-hint">{{ locale.startsWith('zh') ? '点击循环：不变 → +追加 → -移除' : 'Click: keep → +add → -remove' }}</span>
              </div>
              <div class="ref-capsule-wrap">
                <button
                  v-for="pr in propItems"
                  :key="pr.id"
                  type="button"
                  :class="['ref-capsule-btn is-prop', {
                    'is-batch-add': batchBind.propOps[pr.id] === 'add',
                    'is-batch-rem': batchBind.propOps[pr.id] === 'remove',
                  }]"
                  @click="cycleBatchBindOp('propOps', pr.id)"
                >
                  <span class="ref-capsule-avatar">
                    <img v-if="pr.image_url || pr.imageUrl" :src="thumbOf(assetImageSrc(pr))" alt="" />
                    <span v-else>{{ t('episode.ref.shortProp') }}</span>
                  </span>
                  <span class="ref-capsule-name">{{ pr.name }}</span>
                  <span v-if="batchBind.propOps[pr.id] === 'add'" class="batch-op-badge is-add">+</span>
                  <span v-else-if="batchBind.propOps[pr.id] === 'remove'" class="batch-op-badge is-rem">−</span>
                </button>
              </div>
            </div>
          </div>

          <div class="modal-foot">
            <button type="button" class="btn" @click="batchBind.open = false">{{ t('common.cancel') }}</button>
            <button
              type="button"
              class="btn btn-primary"
              :disabled="batchBind.saving || !hasBatchBindChanges"
              @click="applyBatchBind"
            >
              <Loader2 v-if="batchBind.saving" :size="13" class="animate-spin" />
              {{ locale.startsWith('zh') ? `应用到 ${batchBindTargetSbs.length} 个分镜` : `Apply to ${batchBindTargetSbs.length} shots` }}
            </button>
          </div>
        </div>
      </div>
    </main>
    </div>
  </div>
</template>

<script setup>
import { toast } from 'vue-sonner'
import { useI18n } from 'vue-i18n'
import {
  Users, FileText, FolderKanban, Clapperboard, Download, DownloadCloud, Loader2,
  Plus, X, ListTodo, CircleHelp, History, ArrowRight,
  Play, Square, SkipBack, SkipForward, Maximize2, Film,
  Link2, AtSign, Sparkles, Check, CheckCircle2, BookOpen,
  Lock, SlidersHorizontal, AlertTriangle,
} from 'lucide-vue-next'
import { sheetRequest, gridVideoRequest, canMatchFrame } from '~/utils/shot-production.js'
import { produceEpisode } from '~/utils/episode-production.js'
import { api, dramaAPI, episodeAPI, storyboardAPI, characterAPI, sceneAPI, propAPI, taskAPI, mergeAPI, aiConfigAPI, uploadAPI } from '~/composables/useApi'
import { startTour, autoTour } from '~/composables/useTour'
import { useAgent } from '~/composables/useAgent'
import { useFiremuxPricing } from '~/composables/useFiremuxPricing'
import { resolveTextModelSelection } from '~/utils/text-model-selection'
import { resolveServerSyncAction, hasUnsavedValue, createDebouncedTask } from '~/utils/script-persistence'
import { normalizeSnapshotStoryboards, parseOptimizeState, resolveStep01Lists } from '~/utils/storyboard-display'
import { VIDEO_SEGMENT_DURATIONS, resolveVideoDurationPolicy, planVideoParts, formatPartsDuration } from '~/utils/video-duration'
import { assetHasGeneratedImage, assetImageClearPayload, collectStylingImageIds } from '~/utils/asset-delete'
import { isAssetImageLocal } from '~/utils/asset-image'
import { configModels, usableConfigs, defaultActiveConfig, resolveModelSelection } from '~/utils/ai-config-defaults'
import PacingPresets from '~/components/PacingPresets.vue'
import BaseSelect from '~/components/BaseSelect.vue'
import { toastError, mapError, parseErrorDetail, MODERATION_RE } from '~/composables/useToast'
import LocaleSwitcher from '~/components/LocaleSwitcher.vue'
import EpisodeSnapshotModal from '~/components/EpisodeSnapshotModal.vue'
import StudioTopbar from '~/components/episode/StudioTopbar.vue'
import StudioSidebar from '~/components/episode/StudioSidebar.vue'
import StageScriptPanel from '~/components/episode/StageScriptPanel.vue'
import StageExportPanel from '~/components/episode/StageExportPanel.vue'
import EpisodeTaskDrawer from '~/components/episode/EpisodeTaskDrawer.vue'
import EpisodeAssetDetailModal from '~/components/episode/EpisodeAssetDetailModal.vue'
import EpisodeDialogs from '~/components/episode/EpisodeDialogs.vue'
import EpisodeRefPickerModal from '~/components/episode/EpisodeRefPickerModal.vue'
import ShotTakesPanel from '~/components/episode/ShotTakesPanel.vue'

definePageMeta({ layout: 'studio' })

const { t, locale } = useI18n()

const route = useRoute()
const dramaId = Number(route.params.id)
const episodeNumber = Number(route.params.episodeNumber)

const drama = ref(null), episode = ref(null), chars = ref([]), scenes = ref([]), propItems = ref([]), sbs = ref([]), mergeData = ref(null)
// 工作台面板位置记忆（按剧集隔离）：仅页面刷新(reload)时恢复到上次所在步骤；
// 从列表/详情页点击进入时始终默认「剧本」面板
const PANEL_STORE_KEY = `huobao:workbench:panel:${dramaId}:${episodeNumber}`
const isPageReload = (() => {
  try { return performance.getEntriesByType('navigation')[0]?.type === 'reload' } catch { return false }
})()
const storedPanel = (() => {
  if (!isPageReload) return null
  try { return JSON.parse(localStorage.getItem(PANEL_STORE_KEY) || 'null') } catch { return null }
})()
// 首个 refresh 时若已恢复面板位置，跳过按内容自动重置 scriptStep
let panelRestored = !!storedPanel
const panel = ref(['production', 'export'].includes(storedPanel?.panel) ? storedPanel.panel : 'script')
const { running: rn, runningType: rt, stepLabel: agentStepLabel, abort: abortAgent, run: runAgent, lastDone: agentLastDone } = useAgent()
const {
  ensureFiremuxPricing,
  isFiremuxConfig,
  formatFiremuxUnitBadge,
  formatCostPair,
  estimateFiremuxVideoCost,
} = useFiremuxPricing()
const firemuxCostSummary = ref(null)
const burnSubtitlesOnMerge = ref(false)
const snapshotModal = ref({ open: false, type: 'script' })
function openSnapshots(type) {
  snapshotModal.value = { open: true, type }
}
function triggerAssetDetailGenImage() {
  const id = assetDetail.value?.item?.id
  if (!id) return
  if (assetDetail.value.type === 'character') {
    if (activeStylingId.value != null) genCharStylingImg(id, activeStylingId.value)
    else genCharImg(id)
  } else if (assetDetail.value.type === 'scene') genSceneImg(id)
  else genPropImg(id)
}
function triggerAssetDetailUploadImage() {
  const id = assetDetail.value?.item?.id
  if (!id) return
  if (assetDetail.value.type === 'character' && activeStylingId.value != null) {
    uploadCharStylingImage(id, activeStylingId.value)
    return
  }
  uploadAssetImage(assetDetail.value.type, id)
}
function triggerAssetDetailPullImage() {
  const id = assetDetail.value?.item?.id
  if (!id) return
  if (assetDetail.value.type === 'character' && activeStylingId.value != null) return
  pullAssetImage(assetDetail.value.type, id)
}

const localRaw = ref(''), localScript = ref('')
const optimizeResult = ref(null)
const rawContent = computed(() => episode.value?.content || '')
const scriptContent = computed(() => episode.value?.script_content || episode.value?.scriptContent || '')
const epId = computed(() => episode.value?.id || 0)
const rawLen = computed(() => localRaw.value.replace(/\s/g, '').length || 0)
const scriptLen = computed(() => localScript.value.replace(/\s/g, '').length || 0)

// ===== 本集分镜参数：每段分镜时长（10/15/30/45 秒，NULL=自动混选）与剧本分镜数量（NULL=AI 匹配） =====
const episodeSegmentDuration = computed(() => {
  const raw = episode.value?.segment_duration_sec ?? episode.value?.segmentDurationSec
  if (raw == null || raw === '') return null
  const n = Number(raw)
  return VIDEO_SEGMENT_DURATIONS.includes(n) ? n : null
})
const episodeStoryboardCount = computed(() => {
  const raw = episode.value?.storyboard_count ?? episode.value?.storyboardCount
  if (raw == null || raw === '') return null
  const n = Number(raw)
  return Number.isInteger(n) && n >= 1 && n <= 99 ? n : null
})
const episodeDurationLocked = computed(() => episodeSegmentDuration.value != null)
const episodeParamsDialog = ref({ open: false, saving: false, segmentDuration: 15, countMode: 'auto', storyboardCount: 10 })
const episodeParamsDurationOptions = computed(() => [
  { label: t('episode.params.durationAuto'), value: 0 },
  ...VIDEO_SEGMENT_DURATIONS.map(n => ({ label: t('detail.epCreate.durationOption', { s: n }), value: n })),
])
const episodeParamsCountModeOptions = computed(() => ([
  { label: t('detail.epCreate.countAuto'), value: 'auto' },
  { label: t('detail.epCreate.countFixed'), value: 'fixed' },
]))
const episodeParamsCountValue = computed(() => {
  if (episodeParamsDialog.value.countMode !== 'fixed') return null
  const raw = String(episodeParamsDialog.value.storyboardCount ?? '').trim()
  if (!/^\d+$/.test(raw)) return NaN
  const n = Number(raw)
  return n >= 1 && n <= 99 ? n : NaN
})
const episodeParamsValid = computed(() => !Number.isNaN(episodeParamsCountValue.value))
const episodeParamsPillLabel = computed(() => {
  const d = episodeSegmentDuration.value
  const n = episodeStoryboardCount.value
  const durText = d ? t('episode.params.pillDuration', { s: d }) : t('episode.params.pillDurationAuto')
  const countText = n ? t('episode.params.pillCount', { n }) : t('episode.params.pillCountAuto')
  return `${durText} · ${countText}`
})
const constraintCheck = ref(null)
const constraintMismatch = computed(() => {
  const c = constraintCheck.value
  if (!c) return null
  const durations = Array.isArray(c.durations) ? c.durations : []
  const count = c.expectedCount != null && c.actualCount != null && Number(c.expectedCount) !== Number(c.actualCount)
  if (!count && !durations.length) return null
  return { ...c, durations, count }
})
function openEpisodeParams() {
  episodeParamsDialog.value = {
    open: true,
    saving: false,
    segmentDuration: episodeSegmentDuration.value ?? 0,
    countMode: episodeStoryboardCount.value ? 'fixed' : 'auto',
    storyboardCount: episodeStoryboardCount.value ?? 6,
  }
}
function closeEpisodeParams() {
  if (episodeParamsDialog.value.saving) return
  episodeParamsDialog.value.open = false
}
async function saveEpisodeParams() {
  if (!epId.value || episodeParamsDialog.value.saving) return
  if (!episodeParamsValid.value) { toast.error(t('episode.params.countInvalid')); return }
  episodeParamsDialog.value.saving = true
  try {
    const d = Number(episodeParamsDialog.value.segmentDuration)
    const payload = {
      segment_duration_sec: VIDEO_SEGMENT_DURATIONS.includes(d) ? d : null,
      storyboard_count: episodeParamsDialog.value.countMode === 'fixed' ? Number(episodeParamsCountValue.value) : null,
    }
    const res = await episodeAPI.update(epId.value, payload)
    if (episode.value) {
      episode.value.segment_duration_sec = res?.segment_duration_sec ?? payload.segment_duration_sec
      episode.value.storyboard_count = res?.storyboard_count ?? payload.storyboard_count
    }
    episodeParamsDialog.value.open = false
    toast.success(t('episode.params.saved'))
  } catch (e) {
    toastError(e)
  } finally {
    episodeParamsDialog.value.saving = false
  }
}
function episodeParamsBrief() {
  const d = episodeSegmentDuration.value
  const n = episodeStoryboardCount.value
  const durText = d ? `每段分镜时长 ${d} 秒` : '每段分镜时长：自动（10/15/30/45 秒四档按内容混选）'
  const countText = n
    ? `剧本分镜数量 ${n} 段${d ? `（整集目标总时长 ${n * d} 秒）` : ''}`
    : '剧本分镜数量：AI 匹配（按剧本内容与每段时长自动决定段数）'
  return `${durText}；${countText}`
}
function breakdownConstraintText() {
  const d = episodeSegmentDuration.value
  const n = episodeStoryboardCount.value
  const policy = videoDurationPolicy.value
  const parts = [`本集分镜参数：${episodeParamsBrief()}。`]
  parts.push('标准节奏每段2–4个子镜头，15秒段优先3–4镜，服从模型上限。时间行允许延续同一镜头，切镜只为动作、信息或情绪变化。')
  if (d) parts.push(`全部段落 duration 必须为 ${d} 秒；`)
  if (n) parts.push(`整集必须恰好 ${n} 段，shot_number 从 1 到 ${n}；`)
  if (d && policy.max != null && d > policy.max) {
    const plan = planVideoParts(d, policy)
    parts.push(`当前模型单次上限 ${policy.max} 秒：${d} 秒分镜生成视频时由系统自动拆为 ${formatPartsDuration(plan.parts)} 共 ${plan.parts.length} 条生成后拼接，video_prompt 仍按完整 ${d} 秒时间轴写满 ${d === 10 ? 3 : Math.round(d / 3)} 行（每 3 秒一行）。`)
  }
  return parts.join('')
}
function optimizeConstraintText() {
  const d = episodeSegmentDuration.value
  const n = episodeStoryboardCount.value
  const parts = [`本集分镜参数：${episodeParamsBrief()}。`]
  if (d) parts.push(`所有分镜 duration 必须为 ${d} 秒，不得改成其它值；`)
  if (n) parts.push(`保持 ${n} 段不变，不要新建或删除分镜。`)
  return parts.join('')
}

// ===== STEP 01 分镜输出区：已优化标记（按集 localStorage 持久化）+ 优化前快照版本 =====
const step01OutputTab = ref('storyboard')
const step01Optimize = ref({ optimizedAt: '', summary: '', originalSnapshotId: null })
const step01OriginalSbs = ref([])
const step01OriginalLoading = ref(false)
let pendingOriginalSnapshotId = null
const step01OptimizeKey = id => `huobao:step01:optimize:${id}`
const step01Optimized = computed(() => Boolean(step01Optimize.value.optimizedAt))
const step01Lists = computed(() => resolveStep01Lists({
  optimized: step01Optimized.value,
  current: sbs.value,
  original: step01OriginalSbs.value,
  loadingOriginal: step01OriginalLoading.value,
}))

function persistStep01Optimize() {
  if (!epId.value) return
  try {
    if (step01Optimized.value) localStorage.setItem(step01OptimizeKey(epId.value), JSON.stringify(step01Optimize.value))
    else localStorage.removeItem(step01OptimizeKey(epId.value))
  } catch { /* 静默 */ }
}

function clearStep01Optimize() {
  step01Optimize.value = { optimizedAt: '', summary: '', originalSnapshotId: null }
  step01OriginalSbs.value = []
  step01OriginalLoading.value = false
  pendingOriginalSnapshotId = null
  persistStep01Optimize()
}

async function loadStep01OriginalSnapshot() {
  const snapshotId = step01Optimize.value.originalSnapshotId
  const id = epId.value
  if (!snapshotId || !id) {
    step01OriginalSbs.value = []
    return
  }
  step01OriginalLoading.value = true
  try {
    const detail = await episodeAPI.snapshotDetail(id, snapshotId)
    if (id !== epId.value || step01Optimize.value.originalSnapshotId !== snapshotId) return
    step01OriginalSbs.value = normalizeSnapshotStoryboards(detail?.payload)
  } catch {
    if (id === epId.value) step01OriginalSbs.value = []
  } finally {
    if (id === epId.value) step01OriginalLoading.value = false
  }
}

function loadStep01Optimize(id) {
  step01OriginalSbs.value = []
  step01OriginalLoading.value = false
  pendingOriginalSnapshotId = null
  if (!id) {
    step01Optimize.value = { optimizedAt: '', summary: '', originalSnapshotId: null }
    step01OutputTab.value = 'storyboard'
    return
  }
  let raw = null
  try { raw = localStorage.getItem(step01OptimizeKey(id)) } catch { /* 静默 */ }
  step01Optimize.value = parseOptimizeState(raw)
  if (step01Optimized.value) {
    step01OutputTab.value = 'optimized'
    void loadStep01OriginalSnapshot()
  } else {
    step01OutputTab.value = 'storyboard'
  }
}

watch(epId, id => loadStep01Optimize(id), { immediate: true })

// ===== 拼接导出:镜头选择 + 成片列表 =====
const exportSelectedIds = ref([]) // 勾选的镜头 id
const exportMerges = ref([])      // 成片(拼接记录)列表
let exportSelTouched = false      // 用户手动操作过选择后,不再自动全选

const exportReadyIds = computed(() => sbs.value.filter(s => hasVid(s)).map(s => s.id))
const exportSelectedReadyIds = computed(() => exportSelectedIds.value.filter(id => exportReadyIds.value.includes(id)))

watch(exportReadyIds, (ids) => {
  if (exportSelTouched) {
    exportSelectedIds.value = exportSelectedIds.value.filter(id => ids.includes(id))
  } else {
    exportSelectedIds.value = [...ids]
  }
})

function isExportSelected(id) { return exportSelectedIds.value.includes(id) }
function toggleExportSelect(sb) {
  if (!hasVid(sb)) return
  exportSelTouched = true
  exportSelectedIds.value = isExportSelected(sb.id)
    ? exportSelectedIds.value.filter(x => x !== sb.id)
    : [...exportSelectedIds.value, sb.id]
}
function toggleSelectAllExport() {
  exportSelTouched = true
  exportSelectedIds.value = exportSelectedReadyIds.value.length === exportReadyIds.value.length ? [] : [...exportReadyIds.value]
}

async function loadExportMerges() {
  if (!epId.value) return
  try { exportMerges.value = await mergeAPI.list(epId.value) || [] } catch { /* 静默 */ }
}

const scriptStep = ref(storedPanel ? (storedPanel.scriptStep === 0 ? 0 : 1) : 0)
// 旧版本地存储的 'storyboard' 子步骤已并入 'videos'（视频制作）
const storedProdTab = storedPanel?.prodTab === 'storyboard' ? 'videos' : storedPanel?.prodTab
const prodTab = ref(['assets', 'videos'].includes(storedProdTab) ? storedProdTab : 'assets')
// 面板位置变化即持久化
watch([panel, scriptStep, prodTab], ([p, s, pt]) => {
  try { localStorage.setItem(PANEL_STORE_KEY, JSON.stringify({ panel: p, scriptStep: s, prodTab: pt })) } catch { /* 静默 */ }
})
// ===== 视频制作三栏宽度：拖拽调节 + 全局持久化（双击分隔条恢复默认） =====
const VIDEO_COL_STORE_KEY = 'huobao:workbench:video-cols-v2'
const VIDEO_COL_DEFAULTS = { left: 256, right: 320 }
const VIDEO_COL_LIMITS = { left: [196, 420], right: [256, 520] }
const assetCategoryFilter = ref('all')
const storedVideoCols = (() => {
  try {
    const c = JSON.parse(localStorage.getItem(VIDEO_COL_STORE_KEY) || 'null')
    return c && typeof c === 'object' ? c : null
  } catch { return null }
})()
const clampVideoCol = (which, w) => Math.min(VIDEO_COL_LIMITS[which][1], Math.max(VIDEO_COL_LIMITS[which][0], Math.round(w)))
const videoLeftW = ref(clampVideoCol('left', Number(storedVideoCols?.left) || VIDEO_COL_DEFAULTS.left))
const videoRightW = ref(clampVideoCol('right', Number(storedVideoCols?.right) || VIDEO_COL_DEFAULTS.right))
watch([videoLeftW, videoRightW], ([l, r]) => {
  try { localStorage.setItem(VIDEO_COL_STORE_KEY, JSON.stringify({ left: l, right: r })) } catch { /* 静默 */ }
})
function startVideoColDrag(which, e) {
  if (e.button !== 0) return
  e.preventDefault()
  const target = e.currentTarget
  const startX = e.clientX
  const startW = which === 'left' ? videoLeftW.value : videoRightW.value
  const onMove = (ev) => {
    const dx = ev.clientX - startX
    const w = clampVideoCol(which, which === 'left' ? startW + dx : startW - dx)
    if (which === 'left') videoLeftW.value = w
    else videoRightW.value = w
  }
  const onUp = () => {
    target.removeEventListener('pointermove', onMove)
    target.removeEventListener('pointerup', onUp)
    target.removeEventListener('pointercancel', onUp)
    document.body.classList.remove('is-video-col-dragging')
  }
  document.body.classList.add('is-video-col-dragging')
  target.addEventListener('pointermove', onMove)
  target.addEventListener('pointerup', onUp)
  target.addEventListener('pointercancel', onUp)
  target.setPointerCapture?.(e.pointerId)
}
const activeExtractTab = ref('characters')
const prodTabIdx = computed({
  get: () => prodTabDefs.value.findIndex(d => d.id === prodTab.value),
  set: (v) => { prodTab.value = prodTabDefs.value[v]?.id || 'assets' },
})
const imageConfigs = ref([])
const videoConfigs = ref([])
const textConfigs = ref([])
// 生成时可选模型：空串 = 跟随配置默认（models[0]）；选择持久化到 localStorage，刷新页面后保留
const MODEL_STORE_KEYS = { chat: 'huobao:model:chat', image: 'huobao:model:image', video: 'huobao:model:video' }
function readStoredModel(key, legacyKey = '') {
  try { return localStorage.getItem(key) || (legacyKey && localStorage.getItem(legacyKey)) || '' } catch { return '' }
}
// 顶栏文本模型：适用于所有 Chat Agent 调用（改写/提取/拆镜/视频提示词/最终提示词），空串 = 跟随配置默认
const chatModel = ref(readStoredModel(MODEL_STORE_KEYS.chat, 'huobao:model:rewrite'))
const imageModel = ref(readStoredModel(MODEL_STORE_KEYS.image))
const videoModel = ref(readStoredModel(MODEL_STORE_KEYS.video))
function persistModel(modelRef, key) {
  watch(modelRef, v => {
    try { v ? localStorage.setItem(key, v) : localStorage.removeItem(key) } catch {}
  })
}
persistModel(chatModel, MODEL_STORE_KEYS.chat)
persistModel(imageModel, MODEL_STORE_KEYS.image)
persistModel(videoModel, MODEL_STORE_KEYS.video)
// 左侧菜单栏收起/展开：收起为窄图标栏给内容区让位，持久化到 localStorage
const SIDEBAR_COLLAPSED_KEY = 'huobao:sidebar-collapsed'
const sidebarCollapsed = ref((() => {
  try { return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1' } catch { return false }
})())
function toggleSidebar() {
  sidebarCollapsed.value = !sidebarCollapsed.value
  try {
    sidebarCollapsed.value
      ? localStorage.setItem(SIDEBAR_COLLAPSED_KEY, '1')
      : localStorage.removeItem(SIDEBAR_COLLAPSED_KEY)
  } catch { /* 静默 */ }
}
/** 默认项也传出界面显示的模型和所属配置，覆盖 Agent 文件中的其他默认模型。 */
function chatModelOverride() { return resolveTextModelSelection(textModelOptions.value, chatModel.value).model }
function chatConfigId() { return resolveTextModelSelection(textModelOptions.value, chatModel.value).configId }
const pendingCharImageIds = ref([])
const pendingStylingImageIds = ref([])
const pendingSceneImageIds = ref([])
const pendingPropImageIds = ref([])
const pendingVideoIds = ref([])
const failedVideoMessages = ref({})
// 任务列表面板：顶栏按钮触发的右侧抽屉,按集聚合 sys_task + video_merges
const genTasks = ref([])
const genMerges = ref([])
const taskDrawer = ref(false)
let genTasksTimer = null

function openTaskDrawer() {
  taskDrawer.value = true
  loadGenTasks()
}
function closeTaskDrawer() {
  taskDrawer.value = false
}
const imageViewer = ref({ open: false, src: '', title: '' })
const activeMerge = ref(null) // 成片大预览弹窗中正在播放的拼接记录
const previewShot = ref(null) // 导出页镜头素材预览弹窗中正在播放的分镜
function shotNumberOf(sb) {
  const i = sbs.value.findIndex(s => s.id === sb?.id)
  return i >= 0 ? i + 1 : 0
}
// 导出步骤完成 = 用户手动标记（episodes.status = 'completed'），不再按最新拼接记录推算
const exportDone = computed(() => episode.value?.status === 'completed')
async function toggleExportDone() {
  if (!epId.value) return
  const status = exportDone.value ? 'active' : 'completed'
  try {
    await episodeAPI.update(epId.value, { status })
    if (episode.value) episode.value.status = status
    toast.success(status === 'completed' ? t('episode.export.markedDoneToast') : t('episode.export.unmarkDoneToast'))
  } catch (e) {
    toastError(e)
  }
}
const assetDetail = ref({ open: false, type: '', item: null })
function updateCharacterVoice(id, voice) {
  const patch = { ...voice, voiceAudioUrl: voice.voice_audio_url, voiceAudioName: voice.voice_audio_name }
  const character = chars.value.find(item => item.id === id)
  if (character) Object.assign(character, patch)
  if (assetDetail.value.type === 'character' && assetDetail.value.item?.id === id) Object.assign(assetDetail.value.item, patch)
}
const assetDetailDraft = ref({ appearance: '', styling: '', stylingName: '', prompt: '', lighting: '', description: '' })
const activeStylingId = ref(null)
const creatingStyling = ref(false)
// 最终提示词手动编辑：dirty 时才随保存提交，避免无修改保存误清空 Agent 生成的提示词
const assetPromptDraft = ref('')
const assetPromptDirty = ref(false)
const savingAssetDetail = ref(false)

function isPendingCharImage(id) {
  return pendingCharImageIds.value.includes(id)
}
function isPendingStylingImage(stylingId) {
  return pendingStylingImageIds.value.includes(stylingId)
}

function getActiveDetailStylingCard() {
  if (assetDetail.value.type !== 'character' || activeStylingId.value == null) return null
  return (assetDetail.value.item?.stylings || []).find(s => Number(s.id) === Number(activeStylingId.value)) || null
}

function selectCharacterStylingTab(stylingId) {
  if (assetDetail.value.type !== 'character' || !assetDetail.value.item) return
  activeStylingId.value = stylingId ?? null
  const item = assetDetail.value.item
  const card = getActiveDetailStylingCard()
  assetDetailDraft.value = {
    ...assetDetailDraft.value,
    stylingName: card ? (card.name || '') : '',
    styling: card ? (card.styling || '') : (item.styling || ''),
  }
  assetPromptDraft.value = card
    ? (card.final_prompt || card.finalPrompt || '')
    : (item.final_prompt || item.finalPrompt || '')
  assetPromptDirty.value = false
}

async function createCharacterStyling(name) {
  const char = assetDetail.value.item
  if (!char?.id || creatingStyling.value) return
  const cleanName = String(name || '').trim()
  if (!cleanName) {
    toast.warning(t('episode.styling.nameRequired'))
    return
  }
  creatingStyling.value = true
  try {
    const created = await characterAPI.createStyling(char.id, { name: cleanName })
    const syncList = (target) => {
      if (!target) return
      if (!Array.isArray(target.stylings)) target.stylings = []
      if (!target.stylings.some(s => s.id === created.id)) target.stylings.push(created)
    }
    syncList(char)
    syncList(chars.value.find(c => c.id === char.id))
    selectCharacterStylingTab(created.id)
    toast.success(t('episode.styling.created', { name: cleanName }))
  } catch (e) {
    toastError(e)
  } finally {
    creatingStyling.value = false
  }
}

async function askDeleteCharacterStyling(card) {
  const char = assetDetail.value.item
  if (!char?.id || !card?.id) return
  if (!window.confirm(t('episode.styling.confirmDeleteCard', { name: card.name }))) return
  try {
    await characterAPI.delStyling(char.id, card.id)
    const prune = (target) => {
      if (target && Array.isArray(target.stylings)) {
        target.stylings = target.stylings.filter(s => s.id !== card.id)
      }
    }
    prune(char)
    prune(chars.value.find(c => c.id === char.id))
    selectCharacterStylingTab(null)
    toast.success(t('episode.styling.deleted'))
    await refresh()
  } catch (e) {
    toastError(e)
  }
}

function openImageViewer(src, title = '') {
  if (!src) return
  imageViewer.value = { open: true, src, title }
}

function closeImageViewer() {
  imageViewer.value = { open: false, src: '', title: '' }
}

function openAssetDetail(type, item, initialStylingId = null) {
  if (!item) return
  assetDetail.value = { open: true, type, item }
  activeStylingId.value = type === 'character' ? (initialStylingId ?? null) : null
  const card = type === 'character' && activeStylingId.value != null
    ? (item.stylings || []).find(s => Number(s.id) === Number(activeStylingId.value))
    : null
  assetDetailDraft.value = {
    appearance: item.appearance || '',
    styling: card ? (card.styling || '') : (item.styling || ''),
    stylingName: card ? (card.name || '') : '',
    prompt: item.prompt || (type === 'prop' ? '' : item.description) || '',
    lighting: item.lighting || '',
    description: item.description || '',
  }
  assetPromptDraft.value = card
    ? (card.final_prompt || card.finalPrompt || '')
    : (item.final_prompt || item.finalPrompt || '')
  assetPromptDirty.value = false
}

function closeAssetDetail() {
  assetDetail.value = { open: false, type: '', item: null }
  activeStylingId.value = null
  assetDetailDraft.value = { appearance: '', styling: '', stylingName: '', prompt: '', lighting: '', description: '' }
  assetPromptDraft.value = ''
  assetPromptDirty.value = false
}

// ─── 手动新增资产 ────────────────────────────────────────────
// 类型短显示名渲染时求值（不模块级固化），逻辑判断一律用 kind code
const assetKindLabelMap = computed(() => ({
  character: t('common.role'),
  scene: t('common.scene'),
  prop: t('common.prop'),
}))
function assetKindLabel(type) {
  return assetKindLabelMap.value[type] || t('episode.asset.fallbackType')
}
const assetCreate = ref({ open: false, type: 'character', saving: false })
const assetCreateDraft = ref({})
const assetCreateTypeLabel = computed(() => assetKindLabel(assetCreate.value.type))

function openAssetCreate(type) {
  assetCreateDraft.value = { name: '', role: '', appearance: '', styling: '', location: '', time: '', prompt: '', lighting: '', type: '', description: '' }
  assetCreate.value = { open: true, type, saving: false }
}

async function saveAssetCreate() {
  const d = assetCreateDraft.value
  const type = assetCreate.value.type
  if (assetCreate.value.saving) return
  if (type === 'scene' ? !d.location?.trim() : !d.name?.trim()) {
    toast.warning(type === 'scene' ? t('episode.create.locationRequired') : t('episode.create.nameRequired'))
    return
  }
  assetCreate.value.saving = true
  try {
    const base = { drama_id: dramaId, episode_id: epId.value }
    if (type === 'character') await characterAPI.create({ ...base, name: d.name, role: d.role, appearance: d.appearance, styling: d.styling })
    else if (type === 'scene') await sceneAPI.create({ ...base, location: d.location, time: d.time, prompt: d.prompt, lighting: d.lighting })
    else await propAPI.create({ ...base, name: d.name, type: d.type, description: d.description })
    toast.success(t('episode.create.created', { type: assetCreateTypeLabel.value }))
    assetCreate.value.open = false
    await refresh()
  } catch (e) {
    toastError(e)
  } finally {
    assetCreate.value.saving = false
  }
}

// ─── 删除资产 ────────────────────────────────────────────────
const assetDelete = ref({ open: false, type: '', item: null, loading: false, imageLoading: false })
const assetDeleteTypeLabel = computed(() => assetKindLabel(assetDelete.value.type))
const assetDeleteName = computed(() => assetDelete.value.item?.name || assetDelete.value.item?.location || '')
const assetDeleteHasImage = computed(() => assetHasGeneratedImage(assetDelete.value.type, assetDelete.value.item))

function askDeleteAsset(type, item) {
  assetDelete.value = { open: true, type, item, loading: false, imageLoading: false }
}

async function confirmDeleteAsset() {
  const { type, item } = assetDelete.value
  if (!item || assetDelete.value.loading || assetDelete.value.imageLoading) return
  assetDelete.value.loading = true
  try {
    if (type === 'character') await characterAPI.del(item.id)
    else if (type === 'scene') await sceneAPI.del(item.id)
    else await propAPI.del(item.id)
    toast.success(t('episode.delete.deleted', { type: assetDeleteTypeLabel.value }))
    assetDelete.value.open = false
    if (assetDetail.value.open && assetDetail.value.type === type && assetDetail.value.item?.id === item.id) closeAssetDetail()
    await refresh()
  } catch (e) {
    toastError(e)
  } finally {
    assetDelete.value.loading = false
  }
}

function applyAssetImageClearedLocally(type, item) {
  const patch = { image_url: null, imageUrl: null, local_path: null, localPath: null }
  const clear = (target) => { if (target) Object.assign(target, patch) }
  clear(item)
  if (type === 'character') for (const st of item?.stylings || []) clear(st)
  const list = type === 'character' ? chars.value : type === 'scene' ? scenes.value : propItems.value
  const listItem = list.find(x => x.id === item.id)
  if (listItem && listItem !== item) {
    clear(listItem)
    if (type === 'character') for (const st of listItem.stylings || []) clear(st)
  }
  if (assetDetail.value.open && assetDetail.value.type === type && assetDetail.value.item?.id === item.id) {
    clear(assetDetail.value.item)
    if (type === 'character') for (const st of assetDetail.value.item.stylings || []) clear(st)
  }
}

// 只清除生成图片，保留资产与文字设定（卡片回到待生成状态）
async function deleteAssetImage() {
  const { type, item } = assetDelete.value
  if (!item || assetDelete.value.loading || assetDelete.value.imageLoading) return
  assetDelete.value.imageLoading = true
  try {
    const payload = assetImageClearPayload()
    if (type === 'character') {
      await characterAPI.update(item.id, payload)
      const stylingIds = collectStylingImageIds(item)
      await Promise.all(stylingIds.map(stylingId => characterAPI.updateStyling(item.id, stylingId, payload)))
    } else if (type === 'scene') {
      await sceneAPI.update(item.id, payload)
    } else {
      await propAPI.update(item.id, payload)
    }
    applyAssetImageClearedLocally(type, item)
    toast.success(t('episode.delete.imageDeleted', { type: assetDeleteTypeLabel.value }))
    assetDelete.value.open = false
    await refresh()
  } catch (e) {
    toastError(e)
  } finally {
    assetDelete.value.imageLoading = false
  }
}

function onAssetPromptInput(event) {
  assetPromptDraft.value = event.target.value
  assetPromptDirty.value = true
}

const assetFinalPrompt = computed(() => {
  const item = assetDetail.value?.item
  if (assetDetail.value?.type === 'character' && activeStylingId.value != null) {
    const card = (item?.stylings || []).find(s => Number(s.id) === Number(activeStylingId.value))
    return card?.final_prompt || card?.finalPrompt || ''
  }
  return item?.final_prompt || item?.finalPrompt || ''
})

const isCurrentDetailGeneratingPrompt = computed(() => {
  const item = assetDetail.value?.item
  if (!item) return false
  if (assetDetail.value.type === 'character' && activeStylingId.value != null) {
    return isGeneratingPrompt('styling', activeStylingId.value)
  }
  return isGeneratingPrompt(assetDetail.value.type, item.id)
})

const isCurrentDetailImagePending = computed(() => {
  const item = assetDetail.value?.item
  if (!item) return false
  if (assetDetail.value.type === 'character' && activeStylingId.value != null) {
    return isPendingStylingImage(activeStylingId.value) || isGeneratingPrompt('styling', activeStylingId.value)
  }
  return isAssetImagePending(assetDetail.value.type, item.id)
})

const isCurrentDetailUploading = computed(() => {
  const item = assetDetail.value?.item
  if (!item) return false
  if (assetDetail.value.type === 'character' && activeStylingId.value != null) {
    return isUploadingAsset('styling', activeStylingId.value)
  }
  return isUploadingAsset(assetDetail.value.type, item.id)
})

const isCurrentDetailPulling = computed(() => {
  const item = assetDetail.value?.item
  if (!item) return false
  if (assetDetail.value.type === 'character' && activeStylingId.value != null) return false
  return isPullingAsset(assetDetail.value.type, item.id)
})

/** 把生成好的最终提示词同步到列表项与弹窗项 */
function applyFinalPrompt(type, id, fp) {
  const patch = { final_prompt: fp, finalPrompt: fp }
  if (type === 'styling') {
    for (const ch of chars.value) {
      const card = (ch.stylings || []).find(s => Number(s.id) === Number(id))
      if (card) Object.assign(card, patch)
    }
    if (assetDetail.value.open && assetDetail.value.type === 'character') {
      const modalCard = (assetDetail.value.item?.stylings || []).find(s => Number(s.id) === Number(id))
      if (modalCard) Object.assign(modalCard, patch)
    }
    return
  }
  const list = type === 'character' ? chars.value : type === 'scene' ? scenes.value : propItems.value
  const target = list.find(x => x.id === id)
  if (target) Object.assign(target, patch)
  if (assetDetail.value.open && assetDetail.value.type === type && assetDetail.value.item?.id === id) {
    Object.assign(assetDetail.value.item, patch)
  }
}

const generatingPromptKeys = ref([])

function isGeneratingPrompt(type, id) {
  return generatingPromptKeys.value.includes(`${type}:${id}`)
}

/** 该资产图片是否在外层「生成」流程中（含提示词阶段与生图阶段） */
function isAssetImagePending(type, id) {
  return type === 'character' ? isPendingCharImage(id) : type === 'scene' ? isPendingSceneImage(id) : isPendingPropImage(id)
}

/**
 * 生成最终提示词（弹窗按钮与外层两段式生图共用同一 key 状态，避免重复触发）
 * force=true 时忽略已有提示词强制重新生成
 * 返回最终提示词；生成失败由接口抛错，Agent 返回空时返回 ''
 */
async function ensureAssetPrompt(type, id, force = false, parentCharId = null) {
  const key = `${type}:${id}`
  if (generatingPromptKeys.value.includes(key)) return ''
  generatingPromptKeys.value.push(key)
  try {
    const res = type === 'styling'
      ? await characterAPI.generateStylingPrompt(parentCharId, id, epId.value, force, chatModelOverride(), chatConfigId())
      : type === 'character'
        ? await characterAPI.generatePrompt(id, epId.value, force, chatModelOverride(), chatConfigId())
        : type === 'scene'
          ? await sceneAPI.generatePrompt(id, epId.value, force, chatModelOverride(), chatConfigId())
          : await propAPI.generatePrompt(id, epId.value, force, chatModelOverride(), chatConfigId())
    const fp = res?.final_prompt || res?.finalPrompt || ''
    if (fp) applyFinalPrompt(type, id, fp)
    return fp
  } finally {
    generatingPromptKeys.value = generatingPromptKeys.value.filter(k => k !== key)
  }
}

/** 弹窗内生成最终提示词（不生图）；已有最终提示词时重新生成（force） */
async function genAssetFinalPrompt() {
  const detail = assetDetail.value
  if (!detail.open || !detail.item?.id) return
  const force = !!assetFinalPrompt.value
  try {
    const fp = detail.type === 'character' && activeStylingId.value != null
      ? await ensureAssetPrompt('styling', activeStylingId.value, force, detail.item.id)
      : await ensureAssetPrompt(detail.type, detail.item.id, force)
    if (!fp) throw new Error(t('episode.asset.promptGenFailedRetry'))
    assetPromptDraft.value = fp
    assetPromptDirty.value = false
    toast.success(force ? t('episode.asset.promptRegenerated') : t('episode.asset.promptGenerated'))
  } catch (e) {
    toastError(e, { fallback: 'episode.asset.promptGenFailed' })
  }
}

async function copyAssetFinalPrompt() {
  const text = assetPromptDraft.value || assetFinalPrompt.value
  if (!text) return
  try {
    await navigator.clipboard.writeText(text)
    toast.success(t('episode.asset.promptCopied'))
  } catch {
    toast.error(t('episode.asset.copyFailed'))
  }
}

async function saveAssetDetail() {
  const detail = assetDetail.value
  if (!detail.open || !detail.item?.id) return
  const item = detail.item

  // 分支 A：角色且当前处于某套变体「造型卡」标签页
  if (detail.type === 'character' && activeStylingId.value != null) {
    const card = getActiveDetailStylingCard()
    if (!card) return
    const charPayload = {}
    if (assetDetailDraft.value.appearance !== (item.appearance || '')) {
      charPayload.appearance = assetDetailDraft.value.appearance
    }
    const cardPayload = {}
    const nextName = String(assetDetailDraft.value.stylingName || '').trim()
    if (!nextName) {
      toast.warning(t('episode.styling.nameRequired'))
      return
    }
    if (nextName !== (card.name || '')) cardPayload.name = nextName
    const stylingTextChanged = assetDetailDraft.value.styling !== (card.styling || '')
    if (stylingTextChanged) cardPayload.styling = assetDetailDraft.value.styling
    if (assetPromptDirty.value) cardPayload.final_prompt = assetPromptDraft.value.trim() || ''

    const hasCharDiff = Object.keys(charPayload).length > 0
    const hasCardDiff = Object.keys(cardPayload).length > 0
    if (!hasCharDiff && !hasCardDiff) {
      toast.info(t('episode.asset.noChanges'))
      return
    }
    savingAssetDetail.value = true
    try {
      if (hasCharDiff) {
        await characterAPI.update(item.id, charPayload)
        Object.assign(item, charPayload)
        const targetChar = chars.value.find(x => x.id === item.id)
        if (targetChar) Object.assign(targetChar, charPayload)
      }
      if (hasCardDiff) {
        const updated = await characterAPI.updateStyling(item.id, card.id, cardPayload)
        const patch = updated || {
          ...cardPayload,
          final_prompt: assetPromptDirty.value ? (cardPayload.final_prompt || null) : (stylingTextChanged ? null : card.final_prompt),
        }
        Object.assign(card, patch)
        const targetChar = chars.value.find(x => x.id === item.id)
        const listCard = (targetChar?.stylings || []).find(s => Number(s.id) === Number(card.id))
        if (listCard) Object.assign(listCard, patch)
        assetPromptDraft.value = card.final_prompt || card.finalPrompt || ''
      }
      assetPromptDirty.value = false
      toast.success(t('episode.asset.saved'))
    } catch (e) {
      toastError(e, { fallback: 'episode.asset.saveFailed' })
    } finally {
      savingAssetDetail.value = false
    }
    return
  }

  // 分支 B：角色默认主造型 / 场景 / 道具
  const payload = {}
  let infoChanged = false
  if (detail.type === 'character') {
    if (assetDetailDraft.value.appearance !== (item.appearance || '')) payload.appearance = assetDetailDraft.value.appearance
    if (assetDetailDraft.value.styling !== (item.styling || '')) payload.styling = assetDetailDraft.value.styling
  } else if (detail.type === 'scene') {
    if (assetDetailDraft.value.prompt !== (item.prompt || '')) payload.prompt = assetDetailDraft.value.prompt
    if (assetDetailDraft.value.lighting !== (item.lighting || '')) payload.lighting = assetDetailDraft.value.lighting
  } else {
    if (assetDetailDraft.value.description !== (item.description || '')) payload.description = assetDetailDraft.value.description
  }
  infoChanged = Object.keys(payload).length > 0
  // 手动编辑过最终提示词才提交；空串视为清空
  if (assetPromptDirty.value) payload.final_prompt = assetPromptDraft.value.trim() || ''
  if (!infoChanged && !assetPromptDirty.value) {
    toast.info(t('episode.asset.noChanges'))
    return
  }
  savingAssetDetail.value = true
  try {
    if (detail.type === 'character') await characterAPI.update(item.id, payload)
    else if (detail.type === 'scene') await sceneAPI.update(item.id, payload)
    else await propAPI.update(item.id, payload)
    // 本地同步：手动编辑的提示词以草稿为准；仅信息字段变更时提示词已被后端置空
    const { final_prompt, ...infoPatch } = payload
    const promptValue = assetPromptDirty.value ? (payload.final_prompt || null) : (infoChanged ? null : (item.final_prompt || item.finalPrompt || null))
    Object.assign(item, infoPatch, { final_prompt: promptValue, finalPrompt: promptValue })
    const list = detail.type === 'character' ? chars.value : detail.type === 'scene' ? scenes.value : propItems.value
    const target = list.find(x => x.id === item.id)
    if (target) Object.assign(target, infoPatch, { final_prompt: promptValue, finalPrompt: promptValue })
    if (assetPromptDirty.value) assetPromptDraft.value = payload.final_prompt || ''
    assetPromptDirty.value = false
    toast.success(t('episode.asset.saved'))
  } catch (e) {
    toastError(e, { fallback: 'episode.asset.saveFailed' })
  } finally {
    savingAssetDetail.value = false
  }
}

function assetImageSrc(item) {
  const raw = item?.image_url || item?.imageUrl || ''
  if (!raw) return ''
  if (/^https?:\/\//i.test(raw) || raw.startsWith('/')) return raw
  return `/${raw}`
}

function assetDetailTitle(detail) {
  if (!detail?.item) return ''
  if (detail.type === 'character') return detail.item.name || t('episode.asset.unnamedChar')
  if (detail.type === 'prop') return detail.item.name || t('episode.asset.unnamedProp')
  return detail.item.location || t('episode.asset.unnamedScene')
}

/** 资产详情弹窗 kicker / aria-label 用长标签 */
function assetTypeLabel(type) {
  return { character: t('episode.asset.typeChar'), scene: t('episode.asset.typeScene'), prop: t('episode.asset.typeProp') }[type] || t('episode.asset.fallbackType')
}

/** 资产详情预览图标题（角色形象/场景图/道具图） */
function assetDetailImageTitle(detail) {
  if (!detail?.item) return ''
  const kindLabel = detail.type === 'character' ? t('episode.asset.charPortrait') : detail.type === 'scene' ? t('episode.asset.sceneImage') : t('common.prop')
  return `${assetDetailTitle(detail)} ${kindLabel}`
}

function characterAppearanceValue(char) {
  return char?.appearance || t('episode.asset.appearanceTodo')
}

function characterStylingValue(char) {
  return char?.styling || t('episode.asset.stylingTodo')
}

function characterVisualSummary(char) {
  return `${t('episode.asset.appearance')}${characterAppearanceValue(char)} · ${t('episode.asset.styling')}${characterStylingValue(char)}`
}

function sceneDescriptionValue(scene) {
  return scene?.prompt || scene?.description || t('episode.asset.sceneDescTodo')
}

function sceneLightingValue(scene) {
  return scene?.lighting || t('episode.asset.sceneLightTodo')
}

function handleImageViewerKeydown(event) {
  if (event.key !== 'Escape') return
  if (imageViewer.value.open) closeImageViewer()
  else if (assetDetail.value.open) closeAssetDetail()
  else if (taskDrawer.value) closeTaskDrawer()
}

onMounted(() => {
  window.addEventListener('keydown', handleImageViewerKeydown)
})

onBeforeUnmount(() => {
  window.removeEventListener('keydown', handleImageViewerKeydown)
  stopGenTasksPolling()
})

function isPendingSceneImage(id) {
  return pendingSceneImageIds.value.includes(id)
}

function isPendingVideo(id) {
  return pendingVideoIds.value.includes(id)
}

function videoFailMessage(id) {
  return failedVideoMessages.value[id] || ''
}

// 内容审核类失败（真人/敏感内容，如火山的 OutputVideoSensitiveContentDetected）：
// 各厂商审核尺度不同，给出切换模型重试的引导
function videoModerationHint(msg) {
  return MODERATION_RE.test(String(msg || '')) ? t('episode.vid.moderationHint') : ''
}

function videoTaskState(sb) {
  if (hasVid(sb)) return 'done'
  if (isPendingVideo(sb?.id)) return 'pending'
  if (videoFailMessage(sb?.id)) return 'failed'
  return 'ready'
}

function latestVideoTask(id) {
  return genTasks.value.filter(task => task.type === 'video' && task.storyboard_id === id)
    .sort((a, b) => b.id - a.id)[0]
}
// 最新分段组（非分段任务即该分镜最新一条）：分段生成时按组聚合状态/恢复/轮询
function latestVideoGroupTasks(id) {
  const tasks = genTasks.value.filter(t => t.type === 'video' && t.storyboard_id === id)
    .sort((a, b) => b.id - a.id)
  if (!tasks.length) return []
  const group = tasks[0].split_group
  return group ? tasks.filter(t => t.split_group === group) : [tasks[0]]
}
function splitGroupForTask(taskId) {
  const task = genTasks.value.find(t => t.id === taskId)
  if (!task?.split_group) return null
  const group = genTasks.value.filter(t => t.type === 'video' && t.storyboard_id === task.storyboard_id && t.split_group === task.split_group)
  return group.length > 1 ? { task_ids: group.map(t => t.id), part_count: group.length } : null
}
const recoverableVideoCount = computed(() => sbs.value.filter(sb => canRecoverVideo(sb.id)).length)
function canRecoverVideo(id) {
  return latestVideoGroupTasks(id).some(task => task.status === 'failed' && task.error_code !== 'generation_failed'
    && !!(task.task_id || task.result_url))
}
function videoAwaitingDelivery(sb) {
  const task = latestVideoTask(sb?.id)
  return !!task && (!!task.result_url || task.error_code === 'delivery_failed' || task.stage === 'transferring')
}
function videoErrorLabel(id, error) {
  const task = latestVideoTask(id)
  if (task?.error_code === 'delivery_failed' || (task?.result_url && task?.status === 'failed')) return t('episode.recovery.downloadFailed')
  if (task?.error_code === 'submission_unknown') return t('episode.recovery.unknownSubmission')
  return mapError(error)
}
function videoErrorDetail(error) {
  const info = parseErrorDetail(error)
  return info.detail && info.detail !== info.summary ? info.detail : ''
}
function videoErrorHint(error) {
  return parseErrorDetail(error).hint || videoModerationHint(error)
}
async function copyVideoDiagnostics(id) {
  const task = latestVideoTask(id)
  if (task) await copyTaskDiagnostics(task.id)
}
async function copyTaskDiagnostics(taskId) {
  try {
    const info = await taskAPI.diagnostics(taskId)
    await navigator.clipboard.writeText(JSON.stringify(info, null, 2))
    toast.success(t('episode.recovery.copied'))
  } catch (error) { toastError(error) }
}
async function recoverVideo(sb) {
  const group = latestVideoGroupTasks(sb.id)
  const failedTasks = group.filter(t => t.status === 'failed')
  if (group.length > 1 && failedTasks.length) {
    if (isPendingVideo(sb.id)) return
    pendingVideoIds.value.push(sb.id)
    try {
      for (const task of failedTasks) await taskAPI.recover(task.id)
      delete failedVideoMessages.value[sb.id]
      await refresh()
      pollVideoGroup({ task_ids: group.map(t => t.id), part_count: group.length }, sb.id)
    } catch (error) {
      pendingVideoIds.value = pendingVideoIds.value.filter(id => id !== sb.id)
      toastError(error)
    }
    return
  }
  const task = failedTasks[0] || latestVideoTask(sb.id)
  if (!task) return
  return recoverTask(task.id, sb.id)
}
async function recoverTask(taskId, storyboardId) {
  if (isPendingVideo(storyboardId)) return
  if (storyboardId) pendingVideoIds.value.push(storyboardId)
  try {
    await taskAPI.recover(taskId)
    delete failedVideoMessages.value[storyboardId]
    const split = splitGroupForTask(taskId)
    await refresh()
    if (split) pollVideoGroup(split, storyboardId)
    else pollVideoGeneration(taskId, storyboardId)
  } catch (error) {
    pendingVideoIds.value = pendingVideoIds.value.filter(id => id !== storyboardId)
    toastError(error)
  }
}

const taskDelete = ref({ open: false, row: null, loading: false })

function askDeleteTask(row) {
  if (!row || row.kind === 'merge' || row.status === 'processing' || row.status === 'pending') return
  taskDelete.value = { open: true, row, loading: false }
}

async function confirmDeleteTask() {
  const row = taskDelete.value.row
  if (!row || row.kind === 'merge' || taskDelete.value.loading) return
  taskDelete.value.loading = true
  try {
    await taskAPI.del(row.id)
    taskDelete.value.open = false
    taskDelete.value.row = null
    toast.success(t('episode.tasks.deleteDone'))
    await loadGenTasks()
  } catch (e) {
    toastError(e, { fallback: 'episode.tasks.deleteFailed' })
  } finally {
    taskDelete.value.loading = false
  }
}

function videoTaskStatusLabel(sb) {
  const state = videoTaskState(sb)
  if (state === 'done') return t('episode.status.done')
  if (state === 'pending') {
    const stage = latestVideoTask(sb.id)?.stage
    return stage === 'downloading' ? t('episode.recovery.downloading')
      : stage === 'transferring' ? t('episode.recovery.transferring') : t('episode.status.generating')
  }
  if (state === 'failed' && latestVideoTask(sb?.id)?.result_url) return t('episode.recovery.localDownloadFailed')
  if (state === 'failed') return t('episode.status.failed')
  return t('episode.status.todo')
}

function videoTaskActionLabel(sb) {
  if (canRecoverVideo(sb?.id)) return t('episode.recovery.restore')
  if (latestVideoTask(sb?.id)?.status === 'failed') return t('episode.recovery.newGeneration')
  const state = videoTaskState(sb)
  if (state === 'done') return t('episode.asset.regen')
  if (state === 'pending') return t('episode.asset.generating')
  return t('episode.asset.generate')
}

const allVideoTaskRows = computed(() => sbs.value.map((sb, index) => {
  const duration = Number(sb.duration || 5)
  const referenceCount = getShotReferenceImages(sb).length
  const sceneName = getSceneName(sb)
  return {
    id: sb.id,
    index,
    storyboard: sb,
    title: sb.description || t('episode.vid.shotN', { n: String(index + 1).padStart(2, '0') }),
    meta: sceneName,
    duration: Number.isFinite(duration) ? duration : 5,
    referenceCount,
    state: videoTaskState(sb),
    // 只有当前处于失败状态才显示错误,避免重试成功的分镜残留历史错误信息
    error: videoTaskState(sb) === 'failed' ? videoFailMessage(sb.id) : '',
  }
}))
// 列表筛选：点击顶部统计徽章过滤（再点一次取消）
const videoListFilter = ref('')
const videoTaskRows = computed(() => {
  if (!videoListFilter.value) return allVideoTaskRows.value
  if (videoListFilter.value === 'todo') {
    return allVideoTaskRows.value.filter(task => task.state === 'idle' || task.state === 'failed')
  }
  return allVideoTaskRows.value.filter(task => task.state === videoListFilter.value)
})
const videoTaskTodoCount = computed(() => allVideoTaskRows.value.filter(task => task.state === 'idle' || task.state === 'failed').length)
const videoTaskDoneCount = computed(() => allVideoTaskRows.value.filter(task => task.state === 'done').length)
const videoTaskFailedCount = computed(() => allVideoTaskRows.value.filter(task => task.state === 'failed').length)
function toggleVideoFilter(state) {
  videoListFilter.value = videoListFilter.value === state ? '' : state
}

// ===== 批量视频：常驻直接勾选 + 生成前确认（视频生成成本高，避免误触全量触发） =====
const videoSelectMode = ref(false)
const selectedVideoSbIds = ref([])
const batchVideoConfirm = ref({ open: false, targets: [] })

function isVideoSbSelected(id) { return selectedVideoSbIds.value.includes(id) }
function toggleVideoSbSelect(id) {
  selectedVideoSbIds.value = isVideoSbSelected(id)
    ? selectedVideoSbIds.value.filter(item => item !== id)
    : [...selectedVideoSbIds.value, id]
}
function toggleVideoSelectMode() {
  videoSelectMode.value = !videoSelectMode.value
  if (!videoSelectMode.value) selectedVideoSbIds.value = []
}
function onVideoTaskRowClick(sb) {
  isSequencePlaying.value = false
  selectedSb.value = sb
}

// ===== NLE 时间轴监视器：Tab 切换 + 整集连续播放 =====
const videoInspectorTab = ref('prompt')
const isSequencePlaying = ref(false)
const monitorVideoEl = ref(null)
const timelineTrackEl = ref(null)

const playableShots = computed(() =>
  allVideoTaskRows.value.filter(row => hasVid(row.storyboard))
)
const boundRefChips = computed(() =>
  refBindableAssets.value.filter(asset => asset.bound)
)

/** 去掉分镜描述开头重复的「【镜头1】」标记，避免每张分镜卡片都醒目显示“镜头1”喧宾夺主 */
function cleanShotSnippet(raw) {
  return String(raw || '')
    .replace(/^\s*(?:【镜头\s*\d+】|\[镜头\s*\d+\]|镜头\s*\d+[:：]?)\s*/g, '')
    .trim() || String(raw || '')
}

function scrollTimelineToShot(shotId) {
  nextTick(() => {
    const el = timelineTrackEl.value?.querySelector(`[data-shot-id="${shotId}"]`)
    el?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' })
  })
}

function selectAdjacentShot(delta) {
  const rows = videoTaskRows.value
  if (!rows.length) return
  const curIdx = rows.findIndex(r => r.storyboard.id === selectedSb.value?.id)
  const nextIdx = Math.min(rows.length - 1, Math.max(0, (curIdx < 0 ? 0 : curIdx) + delta))
  isSequencePlaying.value = false
  selectedSb.value = rows[nextIdx].storyboard
  scrollTimelineToShot(rows[nextIdx].storyboard.id)
}

function playMonitorCurrent() {
  nextTick(() => {
    const video = monitorVideoEl.value
    if (!video) return
    video.currentTime = 0
    void video.play().catch(() => {})
  })
}

function toggleSequencePlay() {
  if (isSequencePlaying.value) {
    isSequencePlaying.value = false
    monitorVideoEl.value?.pause()
    return
  }
  const list = playableShots.value
  if (!list.length) return
  previewVideoUrl.value = ''
  const currentPlayable = list.find(r => r.storyboard.id === selectedSb.value?.id)
  const target = currentPlayable || list[0]
  selectedSb.value = target.storyboard
  isSequencePlaying.value = true
  scrollTimelineToShot(target.storyboard.id)
  playMonitorCurrent()
}

function onMonitorVideoEnded() {
  if (!isSequencePlaying.value) return
  const list = playableShots.value
  const idx = list.findIndex(r => r.storyboard.id === selectedSb.value?.id)
  if (idx >= 0 && idx < list.length - 1) {
    const nextTarget = list[idx + 1]
    previewVideoUrl.value = ''
    selectedSb.value = nextTarget.storyboard
    scrollTimelineToShot(nextTarget.storyboard.id)
    playMonitorCurrent()
  } else {
    isSequencePlaying.value = false
  }
}

watch(panel, () => {
  isSequencePlaying.value = false
})

// 旁白角色识别：按内容语言的关键词匹配（提取产物中的旁白角色不参与画面生成）
function isNarratorCharacter(char) {
  const text = `${char?.name || ''} ${char?.role || ''}`.toLowerCase()
  return ['旁白', '画外音', 'narrator', 'ナレーター', 'ナレーション', '내레이션', '해설'].some(k => text.includes(k))
}

const visualChars = computed(() => chars.value.filter(c => !isNarratorCharacter(c)))
// 集视频分辨率：顶栏直接修改（持久化 episodes.resolution，生成任务按此值锁定）。
// 内部统一存 480p/720p/1080p 三档，界面按当前选中的视频模型显示厂商原生档位
// （Seedance 2.0 480p/720p、Seedance 2.5 480p/720p/1080p、MiniMax H3 768P/2K、MiniMax H3-Fire 480P/768P/1080P、MiniMax H3-Max 480P/768P、Wan 3.0 / HappyWan 480P/720P/1080P、MAGI-2 1080p）
const RESOLUTION_TIERS = {
  volcengine: ['480p', '720p'],
  'volcengine-25': ['480p', '720p', '1080p'],
  minimax: ['720p', '1080p'],
  'minimax-fire': ['480p', '720p', '1080p'],
  'minimax-max': ['480p', '720p'],
  aliyun: ['480p', '720p', '1080p'],
  sandai: ['1080p'],
  'agnes-25': ['720p', '1080p'],
  'agnes-flash': ['720p'],
  'agnes-30': ['1080p'],
  'agnes-unknown': ['480p', '720p', '1080p'],
}
const RESOLUTION_DISPLAY = {
  volcengine: { '480p': '480p', '720p': '720p', '1080p': '720p' },
  'volcengine-25': { '480p': '480p', '720p': '720p', '1080p': '1080p' },
  minimax: { '480p': '768P', '720p': '768P', '1080p': '2K' },
  'minimax-fire': { '480p': '480P', '720p': '768P', '1080p': '1080P' },
  'minimax-max': { '480p': '480P', '720p': '768P', '1080p': '768P' },
  aliyun: { '480p': '480P', '720p': '720P', '1080p': '1080P' },
  sandai: { '480p': '1080p', '720p': '1080p', '1080p': '1080p' },
  'agnes-25': { '480p': '720P', '720p': '720P', '1080p': '1080P' },
  'agnes-flash': { '480p': '720P', '720p': '720P', '1080p': '720P' },
  'agnes-30': { '480p': '1080P', '720p': '1080P', '1080p': '1080P' },
  'agnes-unknown': { '480p': '720P', '720p': '720P', '1080p': '1080P' },
}
const resolutionProvider = computed(() => {
  const cfg = selectedVideoConfig.value
  const provider = String(cfg?.protocol || cfg?.provider || 'volcengine').toLowerCase()
  const activeModel = (effectiveVideoModelLabel.value || '').toLowerCase()
  if (provider === 'volcengine' && activeModel.startsWith('doubao-seedance-2-5')) return 'volcengine-25'
  if (provider === 'minimax' && activeModel === 'minimax-h3-fire') return 'minimax-fire'
  if (provider === 'minimax' && /^minimax-h3-(max|highspeed|lite)/i.test(activeModel)) return 'minimax-max'
  if (provider === 'agnes') {
    if (activeModel.startsWith('agnes-video-3.0')) return 'agnes-30'
    if (activeModel.startsWith('agnes-video-2.5-flash')) return 'agnes-flash'
    if (activeModel.startsWith('agnes-video-2.5')) return 'agnes-25'
    return 'agnes-unknown'
  }
  return RESOLUTION_TIERS[provider] ? provider : 'volcengine'
})
const resolutionOptions = computed(() => RESOLUTION_TIERS[resolutionProvider.value].map(key => ({
  key,
  model: `${RESOLUTION_DISPLAY[resolutionProvider.value][key]} · ${t(`episode.resolution.${key === '480p' ? 'smooth' : key === '720p' ? 'hd' : 'uhd'}`)}`,
})))
const episodeResolution = computed({
  get: () => {
    const v = episode.value?.resolution
    if (resolutionOptions.value.some(o => o.key === v)) return v
    return resolutionOptions.value.find(o => o.key === '720p')?.key || resolutionOptions.value[0]?.key || '720p'
  },
  set: (val) => { void changeEpisodeResolution(val) },
})
async function changeEpisodeResolution(val) {
  if (!episode.value || val === episodeResolution.value) return
  const prev = episode.value.resolution
  episode.value.resolution = val
  const label = resolutionOptions.value.find(o => o.key === val)?.model || val
  try {
    await episodeAPI.update(epId.value, { resolution: val })
    toast.success(t('episode.vid.resolutionSwitched', { label }))
  } catch (e) {
    episode.value.resolution = prev
    toastError(e)
  }
}
// 画面比例在创建项目时固定，视频生成统一使用
const dramaAspectRatio = computed(() => drama.value?.aspect_ratio || drama.value?.aspectRatio || '16:9')

// 生成可选模型列表：配置中的模型数组（首位为配置默认）
// 汇总该类型全部生效配置（启用 + 协议受支持，与后端 getActiveConfig 口径一致）的模型，
// 按 厂商+模型 去重、按优先级排序；选中模型时连同所属配置一起调用
// 选中值使用 'provider/model' 复合键：同名模型可能来自不同厂商（如中转站与官方），必须区分
function collectModelOptions(cfgs) {
  const seen = new Set()
  const out = []
  for (const c of usableConfigs(cfgs)) {
    for (const m of configModels(c)) {
      const key = `${c.provider}/${m}`
      if (seen.has(key)) continue
      seen.add(key)
      out.push({
        key,
        model: m,
        provider: c.provider,
        configId: c.id,
        configName: c.name || c.provider,
        priceBadge: isFiremuxConfig(c) ? formatFiremuxUnitBadge(m) : '',
      })
    }
  }
  return out
}
function hasMultiConfigs(options) {
  return new Set(options.map(o => o.configId)).size > 1
}
const textModelOptions = computed(() => collectModelOptions(textConfigs.value))
const imageModelOptions = computed(() => collectModelOptions(imageConfigs.value))
const videoModelOptions = computed(() => collectModelOptions(videoConfigs.value))
// 生成请求的模型/配置：显式选中才传；默认（空值）交给后端按当前生效配置实时解析
function selectedImageModel() { return resolveModelSelection(imageModelOptions.value, imageModel.value).model }
function selectedImageConfigId() { return resolveModelSelection(imageModelOptions.value, imageModel.value).configId }
function selectedVideoModel() { return resolveModelSelection(videoModelOptions.value, videoModel.value).model }
function selectedVideoConfigId() { return resolveModelSelection(videoModelOptions.value, videoModel.value).configId }
const selectedVideoOption = computed(() => videoModelOptions.value.find(option => option.key === videoModel.value) || null)
const explicitVideoModel = computed(() => selectedVideoOption.value?.model || '')
const selectedVideoConfig = computed(() => {
  const selected = selectedVideoOption.value
  if (selected) return videoConfigs.value.find(config => config.id === selected.configId) || null
  return defaultActiveConfig(videoConfigs.value)
})
const isWan3Video = computed(() => {
  const cfg = selectedVideoConfig.value
  const protocol = String(cfg?.protocol || cfg?.provider || '').toLowerCase()
  return protocol === 'aliyun' || /^(?:wan3\.0-video|happywan)/i.test(explicitVideoModel.value)
})
const isAgnesVideoModel = computed(() => {
  const cfg = selectedVideoConfig.value
  const protocol = String(cfg?.protocol || cfg?.provider || '').toLowerCase()
  return protocol === 'agnes' && /^agnes-video-/i.test(effectiveVideoModelLabel.value || '')
})
const maxVideoDuration = computed(() => {
  const label = effectiveVideoModelLabel.value || ''
  if (isAgnesVideoModel.value) return 12
  if (/^happywan/i.test(label)) return 45
  if (/^(?:doubao-seedance-2-|minimax-h3|magi-2|wan3\.0-video)/i.test(label)) return 30
  return 60
})
const minVideoDuration = computed(() => isAgnesVideoModel.value ? 4 : 2)
const durationUnitLabel = computed(() => isAgnesVideoModel.value
  ? t('episode.inspector.durationUnitAgnes')
  : t('episode.inspector.durationUnit'))

// 参考图上限（Wan 3.0 官方 10 张，其他模型 9 张），绑定素材收集与 @名字 映射统一读取
const refImageLimit = computed(() => isWan3Video.value ? 10 : 9)

// 本次生成的生效配置（模型/分辨率/时长），用于右侧小结与批量确认弹窗
const effectiveVideoModelLabel = computed(() => {
  if (explicitVideoModel.value) return explicitVideoModel.value
  return configModels(selectedVideoConfig.value)[0] || ''
})
const episodeResolutionLabel = computed(() =>
  resolutionOptions.value.find(o => o.key === episodeResolution.value)?.model || episodeResolution.value)
// 短档位标签（480p / 768P / 2K 等厂商原生档位），用于底部生效配置小结
const episodeResolutionShort = computed(() =>
  RESOLUTION_DISPLAY[resolutionProvider.value][episodeResolution.value] || episodeResolution.value)
// 当前视频模型单次时长策略（与后端 video-duration.ts 同一套规则）：用于分段预览与费用估算
const videoDurationPolicy = computed(() => {
  const cfg = selectedVideoConfig.value
  const protocol = String(cfg?.protocol || cfg?.provider || '').toLowerCase()
  return resolveVideoDurationPolicy({ protocol, provider: cfg?.provider, model: effectiveVideoModelLabel.value })
})
const effectiveVideoDuration = computed(() => Number(selectedSb.value?.duration || 10))
// 分段计划：本地策略即时计算；同时向后端 /tasks/video-plan 取权威计划（hxyyds 目录档位等仅后端可知）
const remoteVideoPlans = ref({})
function videoPlanKey(duration) {
  return `${selectedVideoConfig.value?.id || 0}|${explicitVideoModel.value || ''}|${duration}`
}
function normalizeRemotePlan(remote, duration) {
  const rawParts = Array.isArray(remote?.parts) ? remote.parts : []
  if (!rawParts.length) return null
  const parts = rawParts.map((part, i) => ({
    index: Number(part.index) || i + 1,
    startSec: Number(part.startSec ?? part.start_sec) || 0,
    endSec: Number(part.endSec ?? part.end_sec) || duration,
    duration: Number(part.duration) || 0,
  }))
  return { needsSplit: Boolean(remote.needs_split) && parts.length > 1, parts, grid: [], policy: remote.policy || null }
}
async function ensureVideoPlan(duration) {
  const dur = Math.round(Number(duration) || 0)
  if (!(dur > 0) || !epId.value) return
  const key = videoPlanKey(dur)
  if (remoteVideoPlans.value[key] !== undefined) return
  remoteVideoPlans.value = { ...remoteVideoPlans.value, [key]: null }
  try {
    const res = await taskAPI.videoPlan({
      duration: dur,
      config_id: selectedVideoConfigId() || undefined,
      model: selectedVideoModel() || undefined,
    })
    const plan = normalizeRemotePlan(res, dur)
    if (plan) remoteVideoPlans.value = { ...remoteVideoPlans.value, [key]: plan }
  } catch { /* 保留本地规划兜底 */ }
}
function planForDuration(duration) {
  const dur = Math.round(Number(duration) || 0)
  const remote = remoteVideoPlans.value[videoPlanKey(dur)]
  if (remote?.parts?.length) return remote
  return planVideoParts(dur, videoDurationPolicy.value)
}
const selectedVideoSplit = computed(() => planForDuration(effectiveVideoDuration.value))
const selectedVideoSplitHint = computed(() => {
  const dur = effectiveVideoDuration.value
  const plan = selectedVideoSplit.value
  const policy = plan.policy || videoDurationPolicy.value
  if (plan.needsSplit) {
    return {
      warn: false,
      text: t('episode.vid.splitPreview', {
        model: effectiveVideoModelLabel.value || t('episode.vid.defaultModel'),
        max: policy.max,
        count: plan.parts.length,
        parts: formatPartsDuration(plan.parts),
      }),
    }
  }
  const cfg = selectedVideoConfig.value
  const protocol = String(cfg?.protocol || cfg?.provider || '').toLowerCase()
  if (protocol === 'hxyyds') return null
  if (policy.mode === 'passthrough' || policy.max == null) {
    return { warn: true, text: t('episode.vid.splitUnknown', { dur }) }
  }
  return null
})
const batchVideoTotalDuration = computed(() =>
  batchVideoConfirm.value.targets.reduce((sum, sb) => sum + (Number(sb.duration) || 5), 0))
const selectedVideoEstimate = computed(() => {
  const plan = selectedVideoSplit.value
  let usd = 0, cny = 0, matched = false
  for (const part of plan.parts) {
    const est = estimateFiremuxVideoCost(selectedVideoConfig.value, effectiveVideoModelLabel.value, {
      duration: part.duration,
      resolution: episodeResolution.value,
      aspectRatio: dramaAspectRatio.value,
    })
    if (est) { usd += est.usd; cny += est.cny; matched = true }
  }
  if (!matched) return null
  return { usd, cny, label: formatCostPair(usd, cny), breakdown: plan.parts.length > 1 ? `${plan.parts.length} 段合计` : '' }
})
function estimateTargetsCost(targets) {
  if (!targets?.length || !isFiremuxConfig(selectedVideoConfig.value)) return null
  let totalUsd = 0
  let totalCny = 0
  let matched = 0
  for (const sb of targets) {
    const plan = planForDuration(Number(sb.duration) || 5)
    let sbMatched = false
    for (const part of plan.parts) {
      const est = estimateFiremuxVideoCost(selectedVideoConfig.value, effectiveVideoModelLabel.value, {
        duration: part.duration,
        resolution: episodeResolution.value,
        aspectRatio: dramaAspectRatio.value,
      })
      if (est) { totalUsd += est.usd; totalCny += est.cny; sbMatched = true }
    }
    if (sbMatched) matched++
  }
  if (!matched) return null
  return {
    usd: totalUsd,
    cny: totalCny,
    label: formatCostPair(totalUsd, totalCny),
    breakdown: `${matched} 镜合计`,
  }
}
const batchVideoEstimate = computed(() => estimateTargetsCost(batchVideoConfirm.value.targets || []))
const batchVideoSplitSummary = computed(() => {
  const targets = batchVideoConfirm.value.targets || []
  const byDuration = new Map()
  for (const sb of targets) {
    const dur = Number(sb.duration) || 5
    const plan = planForDuration(dur)
    if (!plan.needsSplit) continue
    const row = byDuration.get(dur) || { duration: dur, partsLabel: formatPartsDuration(plan.parts), count: 0 }
    row.count += 1
    byDuration.set(dur, row)
  }
  return [...byDuration.values()].sort((a, b) => a.duration - b.duration)
})
const batchDockTargets = computed(() => {
  const pool = selectedVideoSbIds.value.length
    ? sbs.value.filter(s => selectedVideoSbIds.value.includes(s.id))
    : sbs.value.filter(s => !hasVid(s))
  return pool.filter(s => !isPendingVideo(s.id))
})
const batchDockTotalDuration = computed(() =>
  batchDockTargets.value.reduce((acc, sb) => acc + (Number(sb.duration) || 5), 0)
)
const batchDockEstimate = computed(() => estimateTargetsCost(batchDockTargets.value))

function openBatchVideoConfirm(pool) {
  const targets = pool.filter(s => !isPendingVideo(s.id))
  if (!targets.length) { toast.info(t('episode.vid.noneToGenerate')); return }
  batchVideoConfirm.value = { open: true, targets }
  for (const dur of new Set(targets.map(sb => Number(sb.duration) || 5))) void ensureVideoPlan(dur)
}
function batchVideos() {
  // 有勾选 → 仅所选（允许重出已完成镜头）；否则全部未完成（待生成+失败）
  const useSelection = selectedVideoSbIds.value.length > 0
  const pool = useSelection
    ? sbs.value.filter(s => selectedVideoSbIds.value.includes(s.id))
    : sbs.value.filter(s => !hasVid(s))
  openBatchVideoConfirm(pool)
}
async function retryFailedVideos() {
  await Promise.allSettled(sbs.value.filter(sb => canRecoverVideo(sb.id)).map(recoverVideo))
}
function confirmBatchVideos() {
  const targets = [...batchVideoConfirm.value.targets]
  batchVideoConfirm.value = { open: false, targets: [] }
  if (!targets.length) return
  const ids = targets.map(s => s.id)
  targets.forEach(sb => genVid(sb, { silent: true }))
  toast.success(t('episode.vid.batchStarted', { n: ids.length }))
  watchAsyncResult(() => ids.every(id => {
    const target = sbs.value.find(s => s.id === id)
    const done = !!getVideoUrl(target)
    if (done) pendingVideoIds.value = pendingVideoIds.value.filter(item => item !== id)
    return done
  }), 80, 4000, () => {
    // 轮询 320s 仍未全部完成：清掉本批所有 pending（#136）
    pendingVideoIds.value = pendingVideoIds.value.filter(item => !ids.includes(item))
  })
  selectedVideoSbIds.value = []
  if (videoSelectMode.value) videoSelectMode.value = false
}

// 配置变化后校验持久化的模型是否仍存在（配置被删/模型被移除时回退默认，避免把失效模型传给后端）
function pruneStaleModel(modelRef, optionsRef) {
  watch(optionsRef, opts => {
    if (!modelRef.value || !opts.length) return
    if (opts.some(o => o.key === modelRef.value)) return
    // 旧版本地存储只有裸模型名：能对上则升级为复合键，对不上回退默认
    const legacy = opts.filter(o => o.model === modelRef.value)
    modelRef.value = legacy.length ? legacy[0].key : ''
  }, { immediate: true })
}
pruneStaleModel(chatModel, textModelOptions)
pruneStaleModel(imageModel, imageModelOptions)
pruneStaleModel(videoModel, videoModelOptions)
const textModelMultiCfg = computed(() => hasMultiConfigs(textModelOptions.value))
const imageModelMultiCfg = computed(() => hasMultiConfigs(imageModelOptions.value))
const videoModelMultiCfg = computed(() => hasMultiConfigs(videoModelOptions.value))

// Production step helpers
// ========== 任务列表面板 ==========
async function loadGenTasks() {
  if (!epId.value) return
  try {
    const data = await taskAPI.listByEpisode(epId.value)
    genTasks.value = data?.tasks || []
    genMerges.value = data?.merges || []
    firemuxCostSummary.value = data?.firemux_cost_summary || null

    // 生成中/失败状态只存在内存里,页面刷新后丢失;从 sys_task 记录按分镜恢复,
    // 否则已失败的镜头刷新后会退化成"待生成"
    const videoTasks = genTasks.value.filter(t => t.type === 'video' && t.storyboard_id)
    // 每个分镜按任务分组：分段任务以最新 split_group 为一组聚合状态，旧组/旧任务不干预当前状态
    const tasksBySb = new Map()
    for (const t of videoTasks) {
      const list = tasksBySb.get(t.storyboard_id) || []
      list.push(t)
      tasksBySb.set(t.storyboard_id, list)
    }
    // pending/failed 全量重建而非与现有值并集——否则刷新恢复的"生成中"在任务失败后
    // 永不消退(videoTaskState 中 pending 优先于 failed,重试按钮还被禁用)
    const pending = new Set()
    const failed = {}
    for (const [sbId, list] of tasksBySb) {
      // 分镜已有视频(失败后重试成功)时不再报历史错误
      if (hasVid(sbs.value.find(s => s.id === sbId))) continue
      const sorted = [...list].sort((a, b) => b.id - a.id)
      const latest = sorted[0]
      const group = latest?.split_group
        ? sorted.filter(t => t.split_group === latest.split_group)
        : [latest]
      if (group.some(t => t.status === 'processing')) { pending.add(sbId); continue }
      const failedTask = group.find(t => t.status === 'failed')
      if (failedTask) failed[sbId] = failedTask.error_msg || 'Task failed'
    }
    // 刚点击提交、任务记录尚未加载出来的本地状态保留,避免状态闪退
    for (const id of pendingVideoIds.value) if (!tasksBySb.has(id)) pending.add(id)
    for (const id of Object.keys(failedVideoMessages.value)) {
      if (!tasksBySb.has(Number(id))) failed[id] = failedVideoMessages.value[id]
    }
    pendingVideoIds.value = [...pending]
    failedVideoMessages.value = failed
  } catch { /* 静默失败,不打断其他刷新 */ }
}

let isUnmounted = false
const activeTimers = new Set()
let mergePollTimer = null

function scheduleTimer(fn, ms) {
  if (isUnmounted) return null
  const id = setTimeout(() => {
    activeTimers.delete(id)
    if (!isUnmounted) fn()
  }, ms)
  activeTimers.add(id)
  return id
}

function stopGenTasksPolling() {
  if (genTasksTimer) { clearInterval(genTasksTimer); genTasksTimer = null }
}

function stopMergePolling() {
  if (mergePollTimer) { clearInterval(mergePollTimer); mergePollTimer = null }
}

onUnmounted(() => {
  isUnmounted = true
  void rawAutoSave.flush().catch(() => {})
  stopGenTasksPolling()
  stopMergePolling()
  abortAgent()
  for (const id of activeTimers) clearTimeout(id)
  activeTimers.clear()
})

const genTaskActiveCount = computed(() =>
  genTasks.value.filter(t => t.status === 'processing').length +
  genMerges.value.filter(m => m.status === 'processing' || m.status === 'pending').length
)
const genTaskDoneCount = computed(() =>
  genTasks.value.filter(t => t.status === 'completed').length +
  genMerges.value.filter(m => m.status === 'completed').length
)
const genTaskFailedCount = computed(() =>
  genTasks.value.filter(t => t.status === 'failed').length +
  genMerges.value.filter(m => m.status === 'failed').length
)

function genTaskTargetLabel(task) {
  if (task.storyboard_id) {
    const sb = sbs.value.find(x => x.id === task.storyboard_id)
    const base = t('episode.tasks.sbN', { n: sb?.storyboard_number ?? sb?.storyboardNumber ?? task.storyboard_id })
    const partTotal = Number(task.part_total) || 0
    if (partTotal > 1) return `${base} · ${t('episode.tasks.splitPart', { i: Number(task.part_index) || 1, n: partTotal })}`
    return base
  }
  if (task.character_id) {
    const c = chars.value.find(x => x.id === task.character_id)
    if (task.styling_id && c?.stylings?.length) {
      const st = c.stylings.find(s => Number(s.id) === Number(task.styling_id))
      if (st) return `${t('common.role')} · ${c.name}（${st.name}）`
    }
    return `${t('common.role')} · ${c?.name || task.character_id}`
  }
  if (task.scene_id) {
    const s = scenes.value.find(x => x.id === task.scene_id)
    return `${t('common.scene')} · ${s?.location || task.scene_id}`
  }
  if (task.prop_id) {
    const p = propItems.value.find(x => x.id === task.prop_id)
    return `${t('common.prop')} · ${p?.name || task.prop_id}`
  }
  return t('episode.tasks.generic')
}

// 统一行结构：image / video / merge 三类合并按时间倒序
const genTaskRows = computed(() => {
  const taskRows = genTasks.value.map(t => ({
    key: `task-${t.id}`,
    kind: t.type, // image | video
    id: t.id,
    targetLabel: genTaskTargetLabel(t),
    provider: t.provider || '',
    model: t.model || '',
    status: t.status || 'processing',
    stage: t.stage || '',
    errorCode: t.error_code || '',
    errorMsg: t.error_msg || '',
    storyboardId: t.storyboard_id,
    splitGroup: t.split_group || '',
    partIndex: Number(t.part_index) || 0,
    partTotal: Number(t.part_total) || 0,
    recoverable: t.type === 'video' && t.error_code !== 'generation_failed' && !!(t.task_id || t.result_url),
    previewUrl: t.local_path || t.result_url || '',
    prompt: t.prompt || '',
    cost: t.cost || null,
    createdAt: t.created_at || '',
    completedAt: t.completed_at || '',
  }))
  const mergeRows = genMerges.value.map(m => ({
    key: `merge-${m.id}`,
    kind: 'merge',
    id: m.id,
    targetLabel: t('episode.tasks.fullMerge'),
    provider: m.provider || 'ffmpeg',
    model: m.model || '',
    status: m.status || 'pending',
    errorMsg: m.error_msg || '',
    previewUrl: m.merged_url || '',
    prompt: '',
    createdAt: m.created_at || '',
    completedAt: m.completed_at || '',
  }))
  return [...taskRows, ...mergeRows].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
})

function genTaskKindLabel(kind) {
  return kind === 'image' ? t('common.serviceType.image') : kind === 'video' ? t('common.serviceType.video') : t('episode.tasks.mergeKind')
}

function genTaskStatusLabel(status) {
  if (status === 'completed') return t('episode.status.done')
  if (status === 'failed') return t('episode.status.failed')
  return t('episode.status.generating')
}

// 映射到现有 video-task-status 的样式类:is-done / is-pending / is-failed
function genTaskStateClass(status) {
  if (status === 'completed') return 'done'
  if (status === 'failed') return 'failed'
  return 'pending'
}

// local_path 为站内相对路径补 '/',远端 result_url 原样使用
function genTaskPreviewSrc(url) {
  if (!url) return ''
  return /^https?:\/\//.test(url) ? url : '/' + url
}

function genTaskDuration(row) {
  if (!row.createdAt || !row.completedAt) return ''
  const ms = new Date(row.completedAt).getTime() - new Date(row.createdAt).getTime()
  if (!Number.isFinite(ms) || ms < 0) return ''
  return ms >= 60000 ? `${Math.floor(ms / 60000)}m${Math.round((ms % 60000) / 1000)}s` : `${Math.round(ms / 1000)}s`
}

// 后端任务在刷新/重启后仍可能运行，工作台持续同步，不依赖抽屉是否打开。
let refreshingTasks = false
watch(genTaskActiveCount, active => {
  stopGenTasksPolling()
  if (active > 0) genTasksTimer = setInterval(async () => {
    if (refreshingTasks) return
    refreshingTasks = true
    try { await refresh() } finally { refreshingTasks = false }
  }, 4000)
})

const productionBlockMessage = computed(() => {
  if (!scriptContent.value) return t('episode.prod.scriptFirst')
  return ''
})
const productionBlockActionLabel = computed(() => {
  if (!scriptContent.value) return t('episode.export.gotoScript')
  return t('episode.prod.goBack')
})
function goProductionBlockTarget() {
  if (!scriptContent.value) {
    panel.value = 'script'
    scriptStep.value = rawContent.value ? 1 : 0
    return
  }
  panel.value = 'production'
  prodTab.value = 'assets'
}
const stepLabels = computed(() => [t('episode.script.raw'), t('episode.script.rewrite')])

const charImgCount = computed(() => visualChars.value.filter(c => c.image_url || c.imageUrl).length)
const sceneImgCount = computed(() => scenes.value.filter(s => s.image_url || s.imageUrl).length)
const propImgCount = computed(() => propItems.value.filter(p => p.image_url || p.imageUrl).length)
const shotVidCount = computed(() => sbs.value.filter(s => s.video_url || s.videoUrl).length)
const visualCharTotal = computed(() => visualChars.value.length)
const pendingCharacterImageCount = computed(() => Math.max(visualCharTotal.value - charImgCount.value, 0))
const pendingSceneImageCount = computed(() => Math.max(scenes.value.length - sceneImgCount.value, 0))
const pendingAssetImageCount = computed(() => pendingCharacterImageCount.value + pendingSceneImageCount.value)
const assetTotalCount = computed(() => visualCharTotal.value + scenes.value.length + propItems.value.length)
const assetReadyCount = computed(() => charImgCount.value + sceneImgCount.value + propImgCount.value)

const prodTabDefs = computed(() => [
  { id: 'assets', label: t('episode.prod.assets'), icon: FolderKanban, badge: assetTotalCount.value ? `${assetReadyCount.value}/${assetTotalCount.value}` : '' },
  { id: 'videos', label: t('episode.prod.videos'), icon: Clapperboard, badge: sbs.value.length ? `${shotVidCount.value}/${sbs.value.length}` : '' },
])

const mainStageDefs = computed(() => ([
  { id: 'script', label: t('episode.stage.script'), desc: t('episode.stage.scriptDesc'), icon: FileText },
  { id: 'assets', label: t('episode.prod.assets'), desc: t('episode.stage.assetsDesc'), icon: FolderKanban },
  { id: 'videos', label: t('episode.stage.videos'), desc: t('episode.stage.videosDesc'), icon: Clapperboard },
  { id: 'export', label: t('episode.stage.export'), desc: t('episode.stage.exportDesc'), icon: Download },
]))

const sidebarSections = computed(() => ([
  {
    id: 'script',
    label: t('episode.stage.script'),
    items: [
      { key: 'script:main', label: t('episode.stage.script'), desc: t('episode.stage.scriptDesc'), badge: scriptContent.value ? '✓' : '', icon: FileText },
    ],
  },
  {
    id: 'production',
    label: t('episode.stage.production'),
    items: [
      { key: 'prod:assets', label: t('episode.prod.assets'), desc: t('episode.stage.assetsDesc'), badge: assetTotalCount.value ? `${assetReadyCount.value}/${assetTotalCount.value}` : '', icon: Users },
      { key: 'prod:videos', label: t('episode.prod.videos'), desc: t('episode.stage.videosDesc'), badge: sbs.value.length ? `${shotVidCount.value}/${sbs.value.length}` : '', icon: Clapperboard },
    ],
  },
  {
    id: 'export',
    label: t('episode.stage.export'),
    items: [
      { key: 'export:merge', label: t('episode.stage.mergeExport'), desc: t('episode.stage.exportDesc'), badge: exportDone.value ? '✓' : '', icon: Download },
    ],
  },
]))

// 大环节状态:pending(未开始)/ active(进行中)/ done(已完成)/ none(不显示状态,导出用)
// 进行中 = 环节内有任意进度但未全部完成,或当前正处于该环节
function sectionState(sectionId) {
  if (sectionId === 'export') return 'none'
  const done = sectionId === 'script'
    ? mainStageDone('script')
    : mainStageDone('assets') && mainStageDone('videos')
  if (done) return 'done'

  const hasProgress = sectionId === 'script'
    ? !!(rawContent.value || scriptContent.value)
    : !!(chars.value.length || scenes.value.length || propItems.value.length || sbs.value.length || shotVidCount.value)
  const isCurrent = sectionId === 'script'
    ? panel.value === 'script'
    : panel.value === 'production'
  return (hasProgress || isCurrent) ? 'active' : 'pending'
}

const activeMainStage = computed(() => {
  if (panel.value === 'export') return 'export'
  if (panel.value === 'production') {
    return prodTab.value === 'assets' ? 'assets' : 'videos'
  }
  return 'script'
})

function mainStageDone(stageId) {
  if (stageId === 'script') return !!scriptContent.value
  if (stageId === 'assets') return assetTotalCount.value > 0 && assetReadyCount.value === assetTotalCount.value
  if (stageId === 'videos') {
    return !!sbs.value.length && shotVidCount.value === sbs.value.length
  }
  if (stageId === 'export') return exportDone.value
  return false
}

function goMainStage(stageId) {
  if (stageId === 'script') {
    panel.value = 'script'
    scriptStep.value = Math.min(scriptStep.value, 1)
    return
  }
  if (stageId === 'assets') {
    panel.value = 'production'
    prodTab.value = 'assets'
    return
  }
  if (stageId === 'videos') {
    panel.value = 'production'
    prodTab.value = 'videos'
    return
  }
  panel.value = 'export'
}

const activeSubStepKey = computed(() => {
  if (panel.value === 'script') return 'script:main'
  if (panel.value === 'production') return `prod:${prodTab.value}`
  return 'export:merge'
})

// 步骤跑马灯：四段主流程（剧本 → 资产制作 → 视频制作 → 导出），段点击跳转、当前段流动光效
const mainProgressSteps = computed(() => [
  { id: 'script', label: t('episode.stage.script') },
  { id: 'assets', label: t('episode.prod.assets') },
  { id: 'videos', label: t('episode.stage.videos') },
  { id: 'export', label: t('episode.stage.export') },
])
const currentMainIdx = computed(() => {
  const i = mainProgressSteps.value.findIndex(s => s.id === activeMainStage.value)
  return i < 0 ? 0 : i
})

function goSubStep(key) {
  if (key.startsWith('script:')) {
    panel.value = 'script'
    return
  }
  if (key.startsWith('prod:')) {
    panel.value = 'production'
    prodTab.value = key.replace('prod:', '')
    return
  }
  panel.value = 'export'
}

const pipelineTotal = 2
const pipelineProgress = computed(() =>
  ['script', 'production'].filter(id => sectionState(id) === 'done').length
)

const currentStageLabel = computed(() => {
  if (panel.value === 'script') return t('episode.stage.scriptStage', { step: stepLabels.value[scriptStep.value] })
  if (panel.value === 'production') return t('episode.stage.prodStage', { step: prodTabDefs.value[prodTabIdx.value]?.label || t('episode.stage.production') })
  return exportDone.value ? t('episode.stage.exportDone') : t('episode.stage.exportWaiting')
})

const currentMainStageLabel = computed(() => {
  const current = mainStageDefs.value.find(stage => stage.id === activeMainStage.value)
  return current?.label || t('episode.stage.workbench')
})

const currentSubStageLabel = computed(() => currentStageLabel.value)

const totalDuration = computed(() => sbs.value.reduce((s, sb) => s + (sb.duration || 10), 0))
const selectedSb = ref(null)
watch(
  [effectiveVideoDuration, () => selectedVideoConfig.value?.id, explicitVideoModel],
  ([dur]) => { void ensureVideoPlan(dur) },
  { immediate: true },
)
const selectedVideoTaskNumber = computed(() => {
  const index = videoTaskRows.value.findIndex(task => String(task.id) === String(selectedSb.value?.id))
  return index >= 0 ? index + 1 : 0
})

function updateField(sb, field, value) {
  const current = sb[field] ?? sb[toCamel(field)]
  if (current === value) return
  sb[field] = value
  const camelField = toCamel(field)
  if (camelField !== field) sb[camelField] = value
  storyboardAPI.update(sb.id, { [field]: value }).catch(e => toastError(e))
}

function toCamel(field) {
  return field.replace(/_([a-z])/g, (_, c) => c.toUpperCase())
}

function getStoryboardCharacterIds(sb) {
  return sb?.character_ids || sb?.characterIds || []
}

function getStoryboardCharacters(sb) {
  const ids = getStoryboardCharacterIds(sb)
  return visualChars.value.filter(char => ids.includes(char.id))
}

function getStoryboardScene(sb) {
  const sceneId = sb?.scene_id || sb?.sceneId
  if (!sceneId) return null
  return scenes.value.find(s => s.id === sceneId) || null
}

function isStoryboardCharacterSelected(sb, charId) {
  return getStoryboardCharacterIds(sb).includes(charId)
}

function toggleStoryboardCharacter(sb, charId) {
  const currentIds = getStoryboardCharacterIds(sb)
  const nextIds = currentIds.includes(charId)
    ? currentIds.filter(id => id !== charId)
    : [...currentIds, charId]
  updateField(sb, 'character_ids', nextIds)
}

function getStoryboardPropIds(sb) {
  return sb?.prop_ids || sb?.propIds || []
}

function getStoryboardProps(sb) {
  const ids = getStoryboardPropIds(sb)
  return propItems.value.filter(p => ids.includes(p.id))
}

function isStoryboardPropSelected(sb, propId) {
  return getStoryboardPropIds(sb).includes(propId)
}

function toggleStoryboardProp(sb, propId) {
  const currentIds = getStoryboardPropIds(sb)
  const nextIds = currentIds.includes(propId)
    ? currentIds.filter(id => id !== propId)
    : [...currentIds, propId]
  updateField(sb, 'prop_ids', nextIds)
}

function getSceneName(sb) {
  const scene = getStoryboardScene(sb)
  if (!scene) return ''
  return `${scene.location} · ${scene.time || t('episode.asset.noTime')}`
}

const sceneOptions = computed(() => [
  { label: t('episode.sb.unboundScene'), value: '' },
  ...scenes.value.map(s => ({ label: `${s.location} · ${s.time || t('episode.asset.noTime')}`, value: s.id })),
])


function sceneShotCount(sceneId) {
  return sbs.value.filter(sb => String(sb?.scene_id || sb?.sceneId || '') === String(sceneId)).length
}

// 服务端值 → 本地输入框的同步策略（纯函数见 utils/script-persistence.js）：
// 服务端内容未变化或为空时保留本地输入，避免 refresh() 把未保存的原始内容/剧本清空
const rawSyncState = { key: null, lastServer: '' }
const scriptSyncState = { key: null, lastServer: '' }

function syncLocalFromServer(state, serverValue, localRef) {
  const key = epId.value ? String(epId.value) : null
  const action = resolveServerSyncAction({
    prevKey: state.key,
    key,
    serverValue,
    localValue: localRef.value,
    lastServerValue: state.lastServer,
  })
  if (action === 'sync') {
    localRef.value = serverValue
    state.lastServer = serverValue
  }
  if (key) state.key = key
}

watch(rawContent, v => syncLocalFromServer(rawSyncState, v, localRaw), { immediate: true })
watch(scriptContent, v => syncLocalFromServer(scriptSyncState, v, localScript), { immediate: true })

// 并发刷新序号守卫：多批分镜流式写入连续触发 refresh() 时，丢弃晚返回的旧快照，防止覆盖最新分镜
let refreshSeq = 0

async function refresh() {
  const seq = ++refreshSeq
  try {
    const freshDrama = await dramaAPI.get(dramaId)
    if (seq !== refreshSeq) return
    drama.value = freshDrama
    const ep = drama.value.episodes?.find(e => (e.episode_number || e.episodeNumber) === episodeNumber)
    if (ep) {
      episode.value = ep
      const [nextChars, nextScenes, nextProps, nextSbs] = await Promise.all([
        episodeAPI.characters(ep.id).catch(() => []),
        episodeAPI.scenes(ep.id).catch(() => []),
        episodeAPI.props(ep.id).catch(() => []),
        episodeAPI.storyboards(ep.id),
      ])
      if (seq !== refreshSeq) return
      chars.value = nextChars
      if (assetDetail.value.open && assetDetail.value.type === 'character' && assetDetail.value.item?.id) {
        const freshChar = chars.value.find(c => c.id === assetDetail.value.item.id)
        if (freshChar) Object.assign(assetDetail.value.item, freshChar)
      }
      scenes.value = nextScenes
      propItems.value = nextProps
      sbs.value = nextSbs
      selectedVideoSbIds.value = selectedVideoSbIds.value.filter(id => sbs.value.some(sb => sb.id === id))
      if (sbs.value.length) {
        const currentSelectedId = selectedSb.value?.id
        selectedSb.value = sbs.value.find(sb => sb.id === currentSelectedId) || sbs.value[0]
      } else {
        selectedSb.value = null
      }

      const epHasContent = !!(episode.value?.content)
      const epHasScript = !!(episode.value?.script_content || episode.value?.scriptContent)

      if (panelRestored) {
        // 已恢复到上次所在步骤，跳过自动重置（仅首次加载生效）
        panelRestored = false
      } else if (epHasScript || epHasContent) scriptStep.value = 1
      else scriptStep.value = 0
    }
  } catch (e) {
    toastError(e)
  }
  if (seq !== refreshSeq) return
  try { mergeData.value = await mergeAPI.status(epId.value) } catch {}
  if (seq !== refreshSeq) return
  await Promise.all([loadGenTasks(), loadExportMerges()])
}

let rawSaveInFlight = null
let scriptSaveInFlight = null

async function saveRaw() {
  const id = epId.value
  if (!id) return
  rawAutoSave.cancel()
  const value = localRaw.value
  const task = episodeAPI.update(id, { content: value }).then(() => {
    if (epId.value !== id) return
    rawSyncState.key = String(id)
    rawSyncState.lastServer = value
    if (episode.value) episode.value.content = value
  })
  rawSaveInFlight = task
  try {
    await task
  } finally {
    if (rawSaveInFlight === task) rawSaveInFlight = null
  }
}

async function saveScr() {
  const id = epId.value
  if (!id) return
  const value = localScript.value
  const task = episodeAPI.update(id, { script_content: value }).then(() => {
    if (epId.value !== id) return
    scriptSyncState.key = String(id)
    scriptSyncState.lastServer = value
    if (episode.value) episode.value.script_content = value
  })
  scriptSaveInFlight = task
  try {
    await task
  } finally {
    if (scriptSaveInFlight === task) scriptSaveInFlight = null
  }
}

// 原始内容防抖自动保存：用户不点保存也不会因 refresh/离开而丢失
const rawAutoSave = createDebouncedTask(async () => {
  if (!epId.value) return
  if (!hasUnsavedValue(localRaw.value, rawContent.value)) return
  try { await saveRaw() } catch { /* 自动保存失败静默，仍可手动保存 */ }
}, 800)

watch(localRaw, () => {
  if (!epId.value) return
  if (hasUnsavedValue(localRaw.value, rawContent.value)) rawAutoSave.schedule()
})

async function onSaveRaw() {
  if (!epId.value) return
  if (!hasUnsavedValue(localRaw.value, rawContent.value)) return
  try {
    await saveRaw()
    toast.success(t('episode.script.saved'))
  } catch (e) {
    toastError(e)
  }
}

async function onSaveScript() {
  if (!epId.value) return
  if (!hasUnsavedValue(localScript.value, scriptContent.value)) return
  try {
    await saveScr()
    toast.success(t('episode.script.saved'))
  } catch (e) {
    toastError(e)
  }
}

/** 确保原始内容已落库（执行 Agent / 进入下一步 / 刷新前调用；本地为空而服务端有内容时恢复服务端值，避免误清空） */
async function ensureRawSaved() {
  if (!epId.value) return
  if (rawSaveInFlight) {
    try { await rawSaveInFlight } catch {}
  }
  const local = localRaw.value
  const server = rawContent.value
  if (!local.trim() && server.trim()) {
    localRaw.value = server
    rawSyncState.lastServer = server
    return
  }
  if (hasUnsavedValue(local, server)) await saveRaw()
}

/** 确保标准剧本已落库（本地为空而服务端有内容时恢复服务端值，不覆盖已有剧本） */
async function ensureScriptSaved() {
  if (!epId.value) return
  if (scriptSaveInFlight) {
    try { await scriptSaveInFlight } catch {}
  }
  const local = localScript.value
  const server = scriptContent.value
  if (!local.trim() && server.trim()) {
    localScript.value = server
    scriptSyncState.lastServer = server
    return
  }
  if (hasUnsavedValue(local, server)) await saveScr()
}

async function ensureScriptsSaved() {
  await ensureRawSaved()
  await ensureScriptSaved()
}

// 发给 Agent 的 message 是功能性提示词而非 UI 文案：产出语言由后端全局「内容语言」指令控制，
// 这里保持中文不随界面语言变化
async function doRewrite() {
  if (rn.value) return
  try { await ensureRawSaved() } catch (e) { toastError(e); return }
  runAgent('script_rewriter', `请读取剧本并改写为格式化剧本，然后保存。\n本集分镜参数：${episodeParamsBrief()}。请按工具返回的 workflow_constraints 安排场次与内容量。`, dramaId, epId.value, refresh, chatModelOverride(), chatConfigId())
}

async function skipRewrite() {
  const raw = (localRaw.value || rawContent.value || '').trim()
  if (!raw) {
    toast.warning(t('episode.script.rawRequired'))
    return
  }
  if (rn.value) return
  try {
    await ensureRawSaved()
    localScript.value = raw
    await saveScr()
  } catch (e) {
    toastError(e)
    return
  }
  toast.success(t('episode.script.skipDone'))
  panel.value = 'production'
  prodTab.value = 'assets'
}

async function onNextStep() {
  if (rn.value || !epId.value) return
  try {
    await ensureScriptsSaved()
  } catch (e) {
    toastError(e)
    return
  }
  goMainStage('assets')
}
// 资产提取：按类型独立的异步任务（后端任务表驱动），三类可并行；前端轮询状态直到完成
// label 渲染时求值（语言切换即时生效），key 为逻辑值
const EXTRACT_TARGETS = computed(() => [
  { key: 'characters', label: t('common.role') },
  { key: 'scenes', label: t('common.scene') },
  { key: 'props', label: t('common.prop') },
])
const extractingTargets = ref([])
const extractingLabels = computed(() => EXTRACT_TARGETS.value.filter(x => extractingTargets.value.includes(x.key)).map(x => x.label).join(t('common.listJoin')))
function isExtracting(target) { return extractingTargets.value.includes(target) }

async function doExtract(target) {
  if (isExtracting(target) || !epId.value) return
  try { await ensureScriptsSaved() } catch (e) { toastError(e); return }
  extractingTargets.value.push(target)
  episodeAPI.extract(epId.value, target, chatModelOverride(), chatConfigId())
    .then(() => pollExtractStatus(target))
    .catch(e => {
      extractingTargets.value = extractingTargets.value.filter(x => x !== target)
      toastError(e)
    })
}
function doExtractAll() { EXTRACT_TARGETS.value.forEach(x => doExtract(x.key)) }

function pollExtractStatus(target, attempts = 150) {
  const label = EXTRACT_TARGETS.value.find(x => x.key === target)?.label || target
  const tick = async (left) => {
    if (isUnmounted) return
    try {
      const st = await episodeAPI.extractStatus(epId.value)
      if (isUnmounted) return
      const task = st?.[target]
      if (task && task.status !== 'running') {
        extractingTargets.value = extractingTargets.value.filter(x => x !== target)
        if (task.status === 'done') {
          toast.success(t('episode.extract.done', { type: label }))
          await refresh()
        } else {
          toastError(task.error, { fallback: 'episode.extract.failed' })
        }
        return
      }
    } catch {}
    if (isUnmounted) return
    if (left > 0) scheduleTimer(() => tick(left - 1), 2500)
    else extractingTargets.value = extractingTargets.value.filter(x => x !== target)
  }
  scheduleTimer(() => tick(attempts), 2500)
}

/** 页面加载后恢复仍在运行的提取任务状态（刷新页面不丢进度展示） */
async function syncExtractStatus() {
  if (!epId.value) return
  try {
    const st = await episodeAPI.extractStatus(epId.value)
    for (const x of EXTRACT_TARGETS.value) {
      if (st?.[x.key]?.status === 'running' && !isExtracting(x.key)) {
        extractingTargets.value.push(x.key)
        pollExtractStatus(x.key)
      }
    }
  } catch {}
  try {
    const vp = await episodeAPI.videoPromptsStatus(epId.value)
    if (vp?.status === 'running' && !videoPromptBatch.value.running) {
      videoPromptBatch.value = { running: true, total: vp.total || 0, completed: vp.completed || 0 }
      pollVideoPromptBatch()
    }
  } catch {}
}

// ─── 批量视频提示词：后端异步逐分镜生成，前端轮询进度 ──────────
const videoPromptBatch = ref({ running: false, total: 0, completed: 0 })
// 单个视频提示词生成：按分镜 ID 跟踪，允许不同分镜并行生成（不走全局 rn 锁）
const videoPromptGeneratingIds = ref([])
// 视频制作页多选快捷操作：全选 / 仅选未生成视频（勾选集与批量视频共用 selectedVideoSbIds）
function toggleSelectAllVideos() {
  selectedVideoSbIds.value = selectedVideoSbIds.value.length === sbs.value.length ? [] : sbs.value.map(sb => sb.id)
}
function selectMissingVideos() {
  selectedVideoSbIds.value = sbs.value.filter(sb => !hasVid(sb)).map(sb => sb.id)
}

async function batchVideoPrompts() {
  if (videoPromptBatch.value.running || !epId.value) return
  if (!sbs.value.length) { toast.warning(t('episode.sb.breakFirst')); return }
  // 有勾选 → 仅补齐所选；否则全量补齐缺失
  const ids = selectedVideoSbIds.value.length ? [...selectedVideoSbIds.value] : undefined
  try {
    const res = await episodeAPI.generateVideoPrompts(epId.value, chatModelOverride(), chatConfigId(), ids)
    if (!res?.total) {
      if (res?.already_running) {
        videoPromptBatch.value = { running: true, total: 0, completed: 0 }
        pollVideoPromptBatch()
      } else toast.info(ids ? t('episode.sb.selectedMissing') : t('episode.sb.allHavePrompts'))
      return
    }
    videoPromptBatch.value = { running: true, total: res.total, completed: 0 }
    toast.info(t('episode.sb.batchStarted', { n: res.total }))
    pollVideoPromptBatch()
  } catch (e) {
    toastError(e)
  }
}

function pollVideoPromptBatch(attempts = 240) {
  const tick = async (left) => {
    if (isUnmounted) return
    try {
      const st = await episodeAPI.videoPromptsStatus(epId.value)
      if (isUnmounted) return
      if (st && st.status !== 'running') {
        videoPromptBatch.value = { running: false, total: 0, completed: 0 }
        await refresh()
        if (st.status === 'done') {
          toast.success(st.failed ? t('episode.sb.batchDoneFailed', { n: st.failed }) : t('episode.sb.batchDone'))
        } else {
          toastError(st.error, { fallback: 'episode.sb.batchFailed' })
        }
        return
      }
      if (st) {
        const prev = videoPromptBatch.value.completed
        videoPromptBatch.value = { running: true, total: st.total || 0, completed: st.completed || 0 }
        if ((st.completed || 0) !== prev) await refresh() // 每完成一条刷新，提示词逐步出现
      }
    } catch {}
    if (isUnmounted) return
    if (left > 0) scheduleTimer(() => tick(left - 1), 2500)
    else videoPromptBatch.value = { running: false, total: 0, completed: 0 }
  }
  scheduleTimer(() => tick(attempts), 2500)
}
async function doBreakdown() {
  if (rn.value || !epId.value) return
  try { await ensureScriptsSaved() } catch (e) { toastError(e); return }
  if (!localScript.value.trim()) {
    toast.warning(t('episode.script.rawRequired'))
    return
  }
  constraintCheck.value = null
  optimizeResult.value = null
  clearStep01Optimize()
  const charList = chars.value.length
    ? chars.value.map(c => {
      const stList = Array.isArray(c.stylings) && c.stylings.length
        ? ` [可选造型卡: ${c.stylings.map(s => `${s.name}(styling_id:${s.id})`).join('/')}]`
        : ''
      return `${c.name}(ID:${c.id})${stList}`
    }).join('、')
    : '（当前集还没有角色）'
  const sceneList = scenes.value.length
    ? scenes.value.map(s => `${s.location} · ${s.time || '未设时间'}(ID:${s.id})`).join('、')
    : '（当前集还没有场景）'
  const propList = propItems.value.length
    ? propItems.value.map(p => `${p.name}(ID:${p.id})`).join('、')
    : '（当前集还没有道具）'
  runAgent('storyboard_breaker', `请基于当前集剧本拆分分镜，并为每个分镜段落同时生成 video_prompt（视频生成提示词）。
本次视频模型：${effectiveVideoModelLabel.value}，请按该模型的特性与时长限制生成 video_prompt。
${breakdownConstraintText()}

当前集已有角色：${charList}
当前集已有场景：${sceneList}
当前集已有道具：${propList}

绑定要求：
- 每个镜头必须根据剧本内容，从上述当前集已有角色中选出出场的角色绑定 character_ids（ID 必须来自上述列表；有角色出场就必须绑定，不要遗漏）
- 每个镜头尽量匹配上述已有场景填写 scene_id（ID 必须来自上述列表），不要凭空创造新场景
- 每个镜头出现关键道具（被使用、交接、特写或在画面中明显可见）时，从上述当前集已有道具中绑定 prop_ids（ID 必须来自上述列表）；没有道具出现可传空数组
- 只有纯环境空镜头才可以不绑定角色`, dramaId, epId.value, onBreakdownDone, chatModelOverride(), chatConfigId(), () => refresh())
}

/** 拆分完成后刷新并自动补齐缺失的视频提示词（兜住 Agent 漏写/截断） */
async function onBreakdownDone(result) {
  await refresh()
  const check = result?.constraintCheck || result?.constraint_check || agentLastDone.value?.constraint_check || null
  if (check) {
    const mismatched = Array.isArray(check.mismatched_durations) ? check.mismatched_durations : []
    const countMismatch = check.expected_count != null && Number(check.expected_count) !== Number(check.actual_count)
    constraintCheck.value = (countMismatch || mismatched.length)
      ? {
        expectedCount: check.expected_count,
        actualCount: check.actual_count,
        segmentDuration: check.segment_duration_sec,
        durations: mismatched,
      }
      : null
  } else {
    constraintCheck.value = null
  }
  const missing = sbs.value.filter(sb => !(sb.video_prompt || sb.videoPrompt || '').trim())
  if (missing.length) batchVideoPrompts()
}

/** STEP 01「开始分镜」：保存原始内容与剧本后在当前页运行分镜拆解，结果直接显示在右侧分镜输出区（不跳转页面） */
async function startStoryboard() {
  if (rn.value || !epId.value) return
  const raw = (localRaw.value || rawContent.value || '').trim()
  const script = (localScript.value || scriptContent.value || '').trim()
  if (!raw && !script) {
    toast.warning(t('episode.script.rawRequired'))
    return
  }
  try {
    await ensureRawSaved()
    if (!localScript.value.trim()) localScript.value = script || raw
    await ensureScriptSaved()
  } catch (e) {
    toastError(e)
    return
  }
  optimizeResult.value = null
  clearStep01Optimize()
  step01OutputTab.value = 'storyboard'
  void doBreakdown()
}

/** 「分镜优化」：先自动创建分镜快照，再由 storyboard_optimizer 原地打磨全部分镜（留在当前页，结果进入「镜头优化」tab） */
async function optimizeStoryboards() {
  if (rn.value || !epId.value) return
  if (episodeStoryboardCount.value && sbs.value.length && sbs.value.length !== episodeStoryboardCount.value) {
    toast.warning('当前分镜数量与设置不符，请先重新分镜，再优化镜头。')
    return
  }
  if (!sbs.value.length) {
    toast.warning(t('episode.sb.optimizeNeedStoryboards'))
    return
  }
  try { await ensureScriptsSaved() } catch (e) { toastError(e); return }
  let originalSnapshotId = step01Optimize.value.originalSnapshotId
  try {
    const snap = await episodeAPI.createSnapshot(epId.value, 'storyboards', t('episode.sb.optimizeSnapshotLabel'))
    if (!originalSnapshotId) originalSnapshotId = snap?.id || null
  } catch { /* 快照创建失败不阻断优化 */ }
  pendingOriginalSnapshotId = originalSnapshotId
  optimizeResult.value = null
  const count = sbs.value.length
  runAgent('storyboard_optimizer', `请对当前集全部分镜做一轮优化打磨（共 ${count} 个分镜），并原地更新每个分镜。
本次视频模型：${effectiveVideoModelLabel.value}，请按该模型的特性与时长限制优化 duration 与 video_prompt。
${optimizeConstraintText()}

优化要求：
- 先调用 read_storyboard_context 读取当前集剧本、角色、场景、道具与全部已有分镜
- 对每个分镜调用 update_storyboard 原地优化：景别 shot_type、角度 angle、运镜 movement、画面描述 description（保持【镜头N】结构与台词/旁白写法，台词忠于剧本）、状态卡 result（改写为带标签的分段文本：「状态：… ｜ 画面总人数与唯一性：… ｜ 走位轨迹与空间关系：…」，可追加「光影：…」等段，人物与走位必须与 description 画面一致，不编造）、氛围 atmosphere、时长 duration（只能是 10/15/30/45 秒四档；符合台词时长下限与叙事节奏；本集锁定每段时长时不得改动）、视频提示词 video_prompt（按完整 duration 秒每 3 秒一行写满：10 秒 3 行、15/30/45 秒分别 5/10/15 行；模型单次上限不足由系统自动分段生成并拼接，不要截短；用 @角色名/@场景名 引用素材，有音色的说话角色用 #角色名）
- 保持分镜 ID、数量、顺序与 scene_id/character_ids/prop_ids 绑定不变，不要新建或删除分镜，不要调用 save_storyboards
- 全部更新完成后输出一句不超过 150 字的优化摘要`, dramaId, epId.value, onOptimizeDone, chatModelOverride(), chatConfigId(), () => refresh())
}

async function onOptimizeDone(result) {
  await refresh()
  const summary = String(result?.text || '').trim().replace(/\s+/g, ' ').slice(0, 240)
  optimizeResult.value = { count: sbs.value.length, summary }
  step01Optimize.value = {
    optimizedAt: new Date().toISOString(),
    summary,
    originalSnapshotId: pendingOriginalSnapshotId ?? step01Optimize.value.originalSnapshotId ?? null,
  }
  pendingOriginalSnapshotId = null
  persistStep01Optimize()
  step01OutputTab.value = 'optimized'
  step01OriginalSbs.value = []
  void loadStep01OriginalSnapshot()
  toast.success(t('episode.sb.optimizeDone', { n: sbs.value.length }))
}

/** 历史快照回滚后：分镜回滚则清除已优化标记，避免 STEP 01 展示过期的优化前/后对比 */
async function onSnapshotRestored() {
  if (snapshotModal.value.type === 'storyboards') {
    clearStep01Optimize()
    step01OutputTab.value = 'storyboard'
  }
  await refresh()
}

/** STEP 01 分镜卡片原地编辑保存后：同步本地 sbs（STEP 03 视频制作读取同一份数据，无需刷新页面） */
function onStep01StoryboardSaved({ id, payload } = {}) {
  if (id == null || !payload) return
  const sb = sbs.value.find(item => item.id === id)
  if (sb) Object.assign(sb, payload)
  if (selectedSb.value?.id === id && selectedSb.value !== sb) Object.assign(selectedSb.value, payload)
}

// 按需为单个分镜生成视频提示词：由 prompt_generator 读取分镜字段生成并保存到 video_prompt
async function genVideoPrompt(sb) {
  if (!sb || videoPromptGeneratingIds.value.includes(sb.id)) return
  const idx = sbs.value.indexOf(sb) + 1
  const cfg = selectedVideoConfig.value
  const label = cfg ? `${cfg.name} (${cfg.provider})` : '默认'
  const charNames = getStoryboardCharacters(sb).map(c => c.name).join('、') || '无'
  const propNames = getStoryboardProps(sb).map(p => p.name).join('、') || '无'
  videoPromptGeneratingIds.value.push(sb.id)
  try {
    await api.post(`/agent/prompt_generator/chat`, {
      message: `请为分镜 #${idx}(ID:${sb.id})生成视频提示词(video_prompt)。视频模型:${label},请根据该模型的特性和时长限制生成。
本集分镜参数：${episodeParamsBrief()}。该分镜时长 ${sb.duration || 10} 秒：请按完整 ${sb.duration || 10} 秒时间轴每 3 秒一行写满（10 秒 3 行：0-3、3-6、6-10；15/30/45 秒分别 5/10/15 行）；若模型单次上限小于该时长，系统会在生成视频时按时间行自动切片分段生成并拼接，请按完整时长写满，不要截短。

该分镜信息:时长 ${sb.duration || 10}s;场景:${getSceneName(sb) || '未绑定'};角色:${charNames};道具:${propNames}。

请先调用 read_storyboard_context({ storyboard_id: ${sb.id} }) 仅读取该分镜的画面描述(含【镜头N】子镜头与台词/旁白)、氛围及时长,据此生成 video_prompt(按 3 秒一行写满完整时长、用 @角色名/@场景名/@道具名 引用参考素材；段落内允许多镜头切镜,但不跨场景,切镜点对齐 description 的【镜头N】结构),然后调用 update_storyboard 保存到分镜 ID:${sb.id}。只更新 video_prompt 字段,不要改动其他字段,不要重新拆分整集。`,
      drama_id: dramaId,
      episode_id: epId.value,
      model: chatModelOverride() || undefined,
      config_id: chatConfigId() || undefined,
    })
    toast.success(t('episode.sb.promptGenerated', { n: idx }))
    await refresh()
  } catch (e) {
    toastError(e)
  } finally {
    videoPromptGeneratingIds.value = videoPromptGeneratingIds.value.filter(id => id !== sb.id)
  }
}

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function watchAsyncResult(check, attempts = 24, delay = 2500, onTimeout) {
  void (async () => {
    for (let i = 0; i < attempts; i++) {
      await sleep(delay)
      if (isUnmounted) return
      // refresh() 偶发网络错误不应让轮询整体崩溃退出（#136：6 个调用点
      // 都没兜底，refresh 一次失败即提前停止 pending 永不清理）
      try { await refresh() } catch { /* 静默，不影响下一轮 */ }
      if (isUnmounted || check()) return
    }
    if (isUnmounted) return
    // 轮询耗尽仍未完成：清掉本次挂的 pending 状态，避免「一直显示生成中」
    // 但图片没出来（#136）。onTimeout 由调用方传，负责 toast/记录失败等。
    try { onTimeout?.() } catch { /* 清理回调本身不应再抛 */ }
  })()
}

async function genCharImg(id) {
  try {
    if (!isPendingCharImage(id)) pendingCharImageIds.value.push(id)
    const char = chars.value.find(c => c.id === id)
    if (char && !(char.final_prompt || char.finalPrompt)) {
      toast.info(t('episode.asset.generatingPrompt'))
      try {
        await ensureAssetPrompt('character', id)
      } catch {} // 提示词生成失败不阻断：后端生图前会再兜底生成或回退本地拼接
    }
    await characterAPI.generateImage(id, epId.value, selectedImageModel(), selectedImageConfigId(), chatModelOverride(), chatConfigId())
    toast.success(t('episode.image.generatingChar'))
    await refresh()
    watchAsyncResult(() => {
      const char = chars.value.find(c => c.id === id)
      const done = !!(char?.image_url || char?.imageUrl)
      if (done) pendingCharImageIds.value = pendingCharImageIds.value.filter(item => item !== id)
      return done
    }, 24, 2500, () => {
      // 轮询 60s 仍未完成：清掉 pending 避免「一直显示生成中」（#136）
      pendingCharImageIds.value = pendingCharImageIds.value.filter(item => item !== id)
    })
  } catch (e) {
    pendingCharImageIds.value = pendingCharImageIds.value.filter(item => item !== id)
    toastError(e)
  }
}
async function genCharStylingImg(charId, stylingId) {
  try {
    // 若用户在弹窗中修改了造型卡妆造但尚未点击保存，先自动落库以免生成空妆造
    if (assetDetail.value.open && assetDetail.value.type === 'character' && activeStylingId.value === stylingId) {
      const card = getActiveDetailStylingCard()
      const hasDraftChanges = card && (
        assetDetailDraft.value.styling !== (card.styling || '') ||
        String(assetDetailDraft.value.stylingName || '').trim() !== (card.name || '') ||
        assetPromptDirty.value
      )
      if (hasDraftChanges) await saveAssetDetail()
    }
    if (!isPendingStylingImage(stylingId)) pendingStylingImageIds.value.push(stylingId)
    const char = chars.value.find(c => c.id === charId)
    const card = (char?.stylings || []).find(s => Number(s.id) === Number(stylingId))
    if (card && !(card.final_prompt || card.finalPrompt)) {
      toast.info(t('episode.asset.generatingPrompt'))
      try {
        const fp = await ensureAssetPrompt('styling', stylingId, false, charId)
        if (fp && assetDetail.value.open && activeStylingId.value === stylingId) {
          assetPromptDraft.value = fp
          assetPromptDirty.value = false
        }
      } catch {}
    }
    await characterAPI.generateStylingImage(
      charId,
      stylingId,
      epId.value,
      selectedImageModel(),
      selectedImageConfigId(),
      chatModelOverride(),
      chatConfigId(),
    )
    toast.success(t('episode.image.generatingChar'))
    await refresh()
    const clearStylingPending = () => {
      pendingStylingImageIds.value = pendingStylingImageIds.value.filter(item => item !== stylingId)
    }
    watchAsyncResult(() => {
      const freshChar = chars.value.find(c => c.id === charId)
      const freshCard = (freshChar?.stylings || []).find(s => Number(s.id) === Number(stylingId))
      const done = !!(freshCard?.image_url || freshCard?.imageUrl)
      if (done) clearStylingPending()
      return done
    }, 28, 2500, clearStylingPending)
  } catch (e) {
    pendingStylingImageIds.value = pendingStylingImageIds.value.filter(item => item !== stylingId)
    toastError(e)
  }
}

function batchCharImages() {
  const ids = visualChars.value
    .filter(c => !(c.image_url || c.imageUrl) || (c.stylings || []).some(st => !(st.image_url || st.imageUrl)))
    .map(c => c.id)
  if (!ids.length) { toast.info(t('episode.image.allCharsDone')); return }
  const primaryMissingIds = visualChars.value.filter(c => !(c.image_url || c.imageUrl)).map(c => c.id)
  const stylingMissingIds = visualChars.value.flatMap(c => (c.stylings || []).filter(st => !(st.image_url || st.imageUrl)).map(st => st.id))
  pendingCharImageIds.value = [...new Set([...pendingCharImageIds.value, ...primaryMissingIds])]
  pendingStylingImageIds.value = [...new Set([...pendingStylingImageIds.value, ...stylingMissingIds])]
  characterAPI.batchImages(ids, epId.value, selectedImageModel(), selectedImageConfigId(), chatModelOverride(), chatConfigId(), true).then(async () => {
    toast.success(t('episode.image.batchGeneratingChar'))
    await refresh()
    watchAsyncResult(() => ids.every(id => {
      const char = chars.value.find(c => c.id === id)
      const primaryDone = !!(char?.image_url || char?.imageUrl)
      const stylingsDone = (char?.stylings || []).every(st => {
        const stDone = !!(st.image_url || st.imageUrl)
        if (stDone) pendingStylingImageIds.value = pendingStylingImageIds.value.filter(item => item !== st.id)
        return stDone
      })
      const done = primaryDone && stylingsDone
      if (primaryDone) pendingCharImageIds.value = pendingCharImageIds.value.filter(item => item !== id)
      return done
    }), 36, 2500, () => {
      // 轮询 90s 仍未全部完成：清掉本批所有 pending（#136）
      pendingCharImageIds.value = pendingCharImageIds.value.filter(item => !ids.includes(item))
      pendingStylingImageIds.value = pendingStylingImageIds.value.filter(item => !stylingMissingIds.includes(item))
    })
  }).catch(e => {
    pendingCharImageIds.value = pendingCharImageIds.value.filter(item => !ids.includes(item))
    pendingStylingImageIds.value = pendingStylingImageIds.value.filter(item => !stylingMissingIds.includes(item))
    toastError(e)
  })
}
async function genSceneImg(id) {
  try {
    if (!isPendingSceneImage(id)) pendingSceneImageIds.value.push(id)
    const scene = scenes.value.find(s => s.id === id)
    if (scene && !(scene.final_prompt || scene.finalPrompt)) {
      toast.info(t('episode.asset.generatingPrompt'))
      try {
        await ensureAssetPrompt('scene', id)
      } catch {} // 提示词生成失败不阻断：后端生图前会再兜底生成或回退本地拼接
    }
    await sceneAPI.generateImage(id, epId.value, selectedImageModel(), selectedImageConfigId(), chatModelOverride(), chatConfigId())
    toast.success(t('episode.image.generatingScene'))
    await refresh()
    watchAsyncResult(() => {
      const scene = scenes.value.find(s => s.id === id)
      const done = !!(scene?.image_url || scene?.imageUrl)
      if (done) pendingSceneImageIds.value = pendingSceneImageIds.value.filter(item => item !== id)
      return done
    }, 24, 2500, () => {
      pendingSceneImageIds.value = pendingSceneImageIds.value.filter(item => item !== id)
    })
  } catch (e) {
    pendingSceneImageIds.value = pendingSceneImageIds.value.filter(item => item !== id)
    toastError(e)
  }
}
function isPendingPropImage(id) {
  return pendingPropImageIds.value.includes(id)
}
async function genPropImg(id) {
  try {
    if (!isPendingPropImage(id)) pendingPropImageIds.value.push(id)
    const prop = propItems.value.find(p => p.id === id)
    if (prop && !(prop.final_prompt || prop.finalPrompt)) {
      toast.info(t('episode.asset.generatingPrompt'))
      try {
        await ensureAssetPrompt('prop', id)
      } catch {} // 提示词生成失败不阻断：后端生图前会再兜底生成或回退本地拼接
    }
    await propAPI.generateImage(id, epId.value, selectedImageModel(), selectedImageConfigId(), chatModelOverride(), chatConfigId())
    toast.success(t('episode.image.generatingProp'))
    await refresh()
    watchAsyncResult(() => {
      const prop = propItems.value.find(p => p.id === id)
      const done = !!(prop?.image_url || prop?.imageUrl)
      if (done) pendingPropImageIds.value = pendingPropImageIds.value.filter(item => item !== id)
      return done
    }, 24, 2500, () => {
      pendingPropImageIds.value = pendingPropImageIds.value.filter(item => item !== id)
    })
  } catch (e) {
    pendingPropImageIds.value = pendingPropImageIds.value.filter(item => item !== id)
    toastError(e)
  }
}
function batchSceneImages() {
  const ids = scenes.value.filter(s => !(s.image_url || s.imageUrl)).map(s => s.id)
  if (!ids.length) { toast.info(t('episode.image.allScenesDone')); return }
  pendingSceneImageIds.value = [...new Set([...pendingSceneImageIds.value, ...ids])]
  ids.forEach(id => { sceneAPI.generateImage(id, epId.value, selectedImageModel(), selectedImageConfigId(), chatModelOverride(), chatConfigId()).then(() => refresh()).catch(e => toastError(e)) })
  toast.success(t('episode.image.batchGeneratingScene'))
  watchAsyncResult(() => ids.every(id => {
    const scene = scenes.value.find(s => s.id === id)
    const done = !!(scene?.image_url || scene?.imageUrl)
    if (done) pendingSceneImageIds.value = pendingSceneImageIds.value.filter(item => item !== id)
    return done
  }), 36, 2500, () => {
    pendingSceneImageIds.value = pendingSceneImageIds.value.filter(item => !ids.includes(item))
  })
}
function batchPropImages() {
  const ids = propItems.value.filter(p => !(p.image_url || p.imageUrl)).map(p => p.id)
  if (!ids.length) { toast.info(t('episode.image.allPropsDone')); return }
  pendingPropImageIds.value = [...new Set([...pendingPropImageIds.value, ...ids])]
  ids.forEach(id => { propAPI.generateImage(id, epId.value, selectedImageModel(), selectedImageConfigId(), chatModelOverride(), chatConfigId()).then(() => refresh()).catch(e => toastError(e)) })
  toast.success(t('episode.image.batchGeneratingProp'))
  watchAsyncResult(() => ids.every(id => {
    const prop = propItems.value.find(p => p.id === id)
    const done = !!(prop?.image_url || prop?.imageUrl)
    if (done) pendingPropImageIds.value = pendingPropImageIds.value.filter(item => item !== id)
    return done
  }), 36, 2500, () => {
    pendingPropImageIds.value = pendingPropImageIds.value.filter(item => !ids.includes(item))
  })
}
function getVideoUrl(s) { return s?.video_url || s?.videoUrl || s?.composed_video_url || s?.composedVideoUrl || null }
function hasVid(s) { return !!getVideoUrl(s) }

// ===== 分镜视频历史（一个分镜可能生成多个视频,sys_task 留存全部记录）=====
// 直接复用按集已拉取的 genTasks 派生当前分镜的已完成版本历史，切换镜头零额外请求
const sbVideoHistory = computed(() => {
  const sbId = selectedSb.value?.id
  if (!sbId) return []
  return (Array.isArray(genTasks.value) ? genTasks.value : [])
    .filter(t => t.type === 'video' && Number(t.storyboard_id ?? t.storyboardId) === Number(sbId) && t.status === 'completed' && taskVideoPath(t))
    .sort((a, b) => taskCreatedAt(b).localeCompare(taskCreatedAt(a)))
})

const previewVideoUrl = ref('') // 空表示当前分镜；历史视频可以是本地路径或远程 URL
watch(() => [selectedSb.value?.id, getVideoUrl(selectedSb.value)], () => { previewVideoUrl.value = '' })
const playerLoadFailed = ref(false)
function videoSourceUrl(value) {
  if (!value) return ''
  return /^https?:\/\//i.test(value) ? value : '/' + value.replace(/^\/+/, '')
}
// 未保存完成的新结果先在线播放；下载完成后 refresh 回写的本地视频自动接替。
// 不把临时签名 URL 写入分镜主视频，避免影响本地拼接导出。
const playerVideoUrl = computed(() => {
  if (previewVideoUrl.value) return videoSourceUrl(previewVideoUrl.value)
  const task = latestVideoTask(selectedSb.value?.id)
  const pendingResult = task && task.status !== 'completed' ? taskVideoPath(task) : ''
  return videoSourceUrl(pendingResult || getVideoUrl(selectedSb.value))
})
const playerIsRemote = computed(() => /^https?:\/\//i.test(playerVideoUrl.value))
const loadedMonitorRatio = ref(null)
const monitorAspectRatio = computed(() => {
  if (loadedMonitorRatio.value) return loadedMonitorRatio.value
  const [width, height] = String(dramaAspectRatio.value).split(/[:/]/).map(Number)
  const projectRatio = width / height
  return Number.isFinite(projectRatio) && projectRatio > 0 ? projectRatio : 16 / 9
})
watch(playerVideoUrl, () => {
  playerLoadFailed.value = false
  loadedMonitorRatio.value = null
})

function updateMonitorAspectRatio(event) {
  const video = event.currentTarget
  if (video !== monitorVideoEl.value || !video.videoWidth || !video.videoHeight) return
  loadedMonitorRatio.value = video.videoWidth / video.videoHeight
}

// 注意:/tasks 返回原始行(camelCase),/episodes/:id/generation-tasks 返回 snake_case,两种命名都兼容
function taskVideoPath(t) { return t?.local_path || t?.localPath || t?.result_url || t?.resultUrl || '' }
function taskCreatedAt(t) { return t?.created_at || t?.createdAt || '' }
function isCurrentVideo(t) { const p = taskVideoPath(t); return !!p && p === getVideoUrl(selectedSb.value) }

function previewHistoryVideo(t) {
  previewVideoUrl.value = isCurrentVideo(t) ? '' : taskVideoPath(t)
}

async function setAsMainVideo() {
  const sb = selectedSb.value
  if (!sb || !previewVideoUrl.value || playerIsRemote.value) return
  try {
    await storyboardAPI.update(sb.id, { video_url: previewVideoUrl.value })
    sb.video_url = previewVideoUrl.value
    sb.videoUrl = previewVideoUrl.value
    toast.success(t('episode.vid.setMainDone'))
  } catch (e) { toastError(e, { fallback: 'episode.vid.setMainFailed' }) }
}

async function setHistoryTakeAsMain(task) {
  const sb = selectedSb.value
  const target = taskVideoPath(task)
  if (!sb || !target || /^https?:\/\//i.test(target)) return
  try {
    await storyboardAPI.update(sb.id, { video_url: target })
    sb.video_url = target
    sb.videoUrl = target
    previewVideoUrl.value = ''
    toast.success(t('episode.vid.setMainDone'))
  } catch (e) { toastError(e, { fallback: 'episode.vid.setMainFailed' }) }
}

async function removeHistoryVideo(t) {
  try {
    await taskAPI.del(t.id)
    genTasks.value = genTasks.value.filter(x => x.id !== t.id)
    if (previewVideoUrl.value === taskVideoPath(t)) previewVideoUrl.value = ''
    toast.success(t('episode.vid.historyDeleted'))
  } catch (e) { toastError(e, { fallback: 'common.deleteFailed' }) }
}

function formatHistoryTime(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const p = n => String(n).padStart(2, '0')
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function getStoryboardCharacterStylingId(sb, charId) {
  const map = sb?.character_stylings || sb?.characterStylings || {}
  const val = map[String(charId)] ?? map[charId] ?? null
  return val != null && Number(val) > 0 ? Number(val) : null
}

function resolveCharacterForStoryboard(sb, char) {
  const sid = getStoryboardCharacterStylingId(sb, char?.id)
  const card = sid ? (char?.stylings || []).find(s => Number(s.id) === sid) : null
  const imageUrl = card
    ? (card.image_url || card.imageUrl || '')
    : (char?.image_url || char?.imageUrl || '')
  return {
    card,
    stylingId: card ? card.id : null,
    stylingName: card ? card.name : null,
    imageUrl,
  }
}

function changeShotCharacterStyling(sb, charId, rawStylingId) {
  if (!sb) return
  const sid = rawStylingId ? Number(rawStylingId) : null
  const currentIds = getStoryboardCharacterIds(sb)
  const nextIds = currentIds.includes(charId) ? currentIds : [...currentIds, charId]
  const nextStylings = { ...(sb.character_stylings || sb.characterStylings || {}) }
  if (sid && Number.isInteger(sid) && sid > 0) nextStylings[String(charId)] = sid
  else delete nextStylings[String(charId)]

  sb.character_ids = nextIds
  sb.characterIds = nextIds
  sb.character_stylings = nextStylings
  sb.characterStylings = nextStylings
  storyboardAPI.update(sb.id, { character_ids: nextIds, character_stylings: nextStylings }).catch(e => toastError(e))
}

function gotoGenerateRefAsset(asset) {
  prodTab.value = 'assets'
  if (asset?.kind === 'character') {
    const ch = chars.value.find(c => c.id === asset.id)
    if (ch) openAssetDetail('character', ch, asset.selectedStylingId ?? null)
  }
}

const gridBusy = ref([])
const directionDialog = ref(null)
const gridChoices = ref({})
const continueShots = ref({})
function canContinueShot(sb) {
  const cfg = selectedVideoConfig.value
  const prev = sbs.value.find(row => row.storyboard_number === sb.storyboard_number - 1)
  return canMatchFrame(prev, sb, cfg?.protocol || cfg?.provider) && Boolean(prev?.video_url) && !isPendingVideo(prev.id)
}
const gridPath = sb => sb?.composed_image || sb?.composedImage || ''
const monitorMode = ref('auto')
const gridLoadFailed = ref(false)
const gridFormat = ref('')
const monitorGridUrl = computed(() => videoSourceUrl(gridPath(selectedSb.value)))
const showMonitorGrid = computed(() => monitorMode.value === 'grid' || (monitorMode.value === 'auto' && !!monitorGridUrl.value))
watch([() => selectedSb.value?.id, monitorGridUrl], () => {
  monitorMode.value = 'auto'
  gridLoadFailed.value = false
  gridFormat.value = ''
})
function viewGrid() {
  gridLoadFailed.value = false
  monitorMode.value = 'grid'
}
function readGridSize(event) {
  const { naturalWidth:w, naturalHeight:h } = event.target
  gridFormat.value = w * 9 === h * 16 ? '16:9 · ' + w + ' × ' + h : '旧版 · ' + w + ' × ' + h
}
async function generateGrid(sb) {
  if (!sb || gridBusy.value.includes(sb.id)) return
  if (window.huobaoStyles) return toast.warning('云端样片只可预览，请在本地项目生成九宫格')
  const prompt = [sb.description, sb.video_prompt || sb.videoPrompt].filter(Boolean).join('\n').trim()
  const refs = getShotReferenceImages(sb, true)
  if (!prompt || !refs.length) return toast.warning('请先填写画面描述并绑定至少一张已生成的资产图')
  if (!window.confirm('用当前分镜和 ' + refs.length + ' 张参考图生成一张 16:9 横版九宫格？将调用图片模型，成功后替换此分镜的旧图。')) return
  gridBusy.value.push(sb.id)
  try {
    const task = await taskAPI.generate({...sheetRequest(dramaId,sb,refs),
      model:selectedImageModel(),config_id:selectedImageConfigId()})
    delete gridChoices.value[sb.id]
    toast.success('九宫格任务已提交，可在任务列表查看进度')
    await refresh()
    for (let n=0; n<300; n++) {
      if (disposedGrid) return
      const current = await taskAPI.get(task.id)
      if (current.status === 'failed' || current.status === 'completed') {
        await refresh()
        if (current.status === 'failed') toast.error('九宫格生成失败，请在任务列表检查原因')
        return
      }
      await new Promise(resolve => setTimeout(resolve,4000))
    }
    toast.warning('任务仍在处理，请先查看任务列表，避免重复提交')
  } catch (error) { toastError(error) }
  finally { gridBusy.value = gridBusy.value.filter(id => id !== sb.id) }
}
let disposedGrid = false
onUnmounted(() => { disposedGrid = true })

function getShotReferenceImages(sb, sheet = false) {
  const refs = []
  const pushRef = (value) => {
    if (!value || refs.includes(value) || refs.length >= refImageLimit.value) return
    refs.push(value)
  }
  const scene = getStoryboardScene(sb)
  if (!sheet) pushRef(scene?.image_url || scene?.imageUrl)
  for (const char of getStoryboardCharacters(sb)) {
    pushRef(resolveCharacterForStoryboard(sb, char).imageUrl)
  }
  if (sheet) pushRef(scene?.image_url || scene?.imageUrl)
  for (const prop of getStoryboardProps(sb)) {
    pushRef(prop?.image_url || prop?.imageUrl)
  }
  return refs
}

// 本集全部可绑定素材（场景单选、角色/道具多选），bound 标记是否已绑定
// kind 为英文 code（逻辑值）；typeLabel 为显示名（渲染时求值）
function shotBindableAssets(sb) {
  const out = []
  for (const char of visualChars.value) {
    const resolved = resolveCharacterForStoryboard(sb, char)
    const baseName = char.name || t('episode.asset.unnamedChar')
    out.push({
      key: `character-${char.id}`,
      id: char.id,
      kind: 'character',
      typeLabel: t('common.role'),
      short: t('episode.ref.shortChar'),
      name: resolved.stylingName ? `${baseName} · ${resolved.stylingName}` : baseName,
      displayName: baseName,
      mentionValue: char.name || '',
      meta: resolved.stylingName || char.role || t('episode.asset.charPortrait'),
      imageUrl: resolved.imageUrl,
      ready: !!resolved.imageUrl,
      bound: getStoryboardCharacterIds(sb).includes(char.id),
      stylings: char.stylings || [],
      selectedStylingId: resolved.stylingId,
    })
  }
  for (const scene of scenes.value) {
    const imageUrl = scene.image_url || scene.imageUrl || ''
    out.push({
      key: `scene-${scene.id}`,
      id: scene.id,
      kind: 'scene',
      typeLabel: t('common.scene'),
      short: t('episode.ref.shortScene'),
      name: `${scene.location} · ${scene.time || t('episode.asset.noTime')}`,
      displayName: scene.location || t('common.scene'),
      mentionValue: scene.location || '',
      meta: scene.time || t('episode.asset.sceneImage'),
      imageUrl,
      ready: !!imageUrl,
      bound: (sb?.scene_id || sb?.sceneId) === scene.id,
    })
  }
  for (const prop of propItems.value) {
    const imageUrl = prop.image_url || prop.imageUrl || ''
    const propName = prop.name || t('episode.asset.unnamedProp')
    out.push({
      key: `prop-${prop.id}`,
      id: prop.id,
      kind: 'prop',
      typeLabel: t('common.prop'),
      short: t('episode.ref.shortProp'),
      name: propName,
      displayName: propName,
      mentionValue: prop.name || '',
      meta: prop.type || t('episode.asset.propSingleImage'),
      imageUrl,
      ready: !!imageUrl,
      bound: getStoryboardPropIds(sb).includes(prop.id),
    })
  }
  // 固定顺序（角色→场景→道具，按资产原顺序）：点击绑定/解绑不重排，避免跳动
  return out
}

/** 左侧分镜行迷你头像：按 场景 → 角色 → 道具 顺序展示已绑定素材 */
function shotBoundAvatars(sb) {
  if (!sb) return []
  const list = []
  const scene = getStoryboardScene(sb)
  if (scene) {
    list.push({
      key: `sc-${scene.id}`,
      kind: 'scene',
      name: scene.location || t('common.scene'),
      short: t('episode.ref.shortScene'),
      imageUrl: scene.image_url || scene.imageUrl || '',
    })
  }
  for (const ch of getStoryboardCharacters(sb)) {
    const resolved = resolveCharacterForStoryboard(sb, ch)
    list.push({
      key: `ch-${ch.id}`,
      kind: 'character',
      name: ch.name || t('common.role'),
      short: t('episode.ref.shortChar'),
      imageUrl: resolved.imageUrl || '',
    })
  }
  for (const pr of getStoryboardProps(sb)) {
    list.push({
      key: `pr-${pr.id}`,
      kind: 'prop',
      name: pr.name || t('common.prop'),
      short: t('episode.ref.shortProp'),
      imageUrl: pr.image_url || pr.imageUrl || '',
    })
  }
  return list
}

const promptTextareaRef = ref(null)
const refPickerOpen = ref(false)
const isPromptDragOver = ref(false)

function openRefPickerModal() {
  refPickerOpen.value = true
}

function openBatchBindFromPicker() {
  refPickerOpen.value = false
  openBatchBindModal()
}

function onRefCardDragStart(e, slot) {
  const token = String(slot?.mentionValue || slot?.displayName || '').trim()
  if (!token || !e?.dataTransfer) return
  e.dataTransfer.effectAllowed = 'copy'
  e.dataTransfer.setData('application/x-huobao-mention', `@${token}`)
  e.dataTransfer.setData('text/plain', `@${token}`)
}

function onPromptDragOver(e) {
  if (e?.dataTransfer?.types?.includes('application/x-huobao-mention')) {
    isPromptDragOver.value = true
  }
}

function onPromptDragLeave(e) {
  if (!e?.currentTarget?.contains(e.relatedTarget)) {
    isPromptDragOver.value = false
  }
}

function onPromptDrop(e) {
  isPromptDragOver.value = false
  const mention = e?.dataTransfer?.getData('application/x-huobao-mention')
  if (!mention) return
  promptTextareaRef.value?.insertToken(mention)
}

async function clearShotBindings() {
  const sb = selectedSb.value
  if (!sb) return
  const payload = { scene_id: null, character_ids: [], prop_ids: [], character_stylings: {} }
  sb.scene_id = null
  sb.sceneId = null
  sb.character_ids = []
  sb.characterIds = []
  sb.prop_ids = []
  sb.propIds = []
  sb.character_stylings = {}
  sb.characterStylings = {}
  try {
    await storyboardAPI.update(sb.id, payload)
    toast.success(locale.value.startsWith('zh') ? '已清空本镜参考素材' : 'Cleared shot references')
  } catch (e) {
    toastError(e)
  }
}

const refBindableAssets = computed(() => {
  const sb = selectedSb.value
  return sb ? shotBindableAssets(sb) : []
})

/** 本镜已生效参考槽位（按生成时实际传入顺序：场景 → 角色 → 道具，并附带 @图片N 序号） */
const boundRefSlots = computed(() => {
  const bound = refBindableAssets.value.filter(a => a.bound)
  const ordered = [
    ...bound.filter(a => a.kind === 'scene'),
    ...bound.filter(a => a.kind === 'character'),
    ...bound.filter(a => a.kind === 'prop'),
  ]
  const seenUrls = new Set()
  let idx = 0
  return ordered.map(a => {
    let refOrder = null
    if (a.ready && a.imageUrl && !seenUrls.has(a.imageUrl) && idx < refImageLimit.value) {
      seenUrls.add(a.imageUrl)
      idx += 1
      refOrder = idx
    }
    return { ...a, refOrder }
  })
})

/** 检测视频提示词或分镜描述里提到了但尚未绑定的资产（双向联动） */
const unboundMentionedAssets = computed(() => {
  const sb = selectedSb.value
  if (!sb) return []
  const hay = `${sb.video_prompt || sb.videoPrompt || ''}\n${sb.description || ''}`
  if (!hay.trim()) return []
  return refBindableAssets.value.filter(asset => {
    if (asset.bound) return false
    const token = String(asset.mentionValue || '').trim()
    if (!token) return false
    if (hay.includes(`@${token}`)) return true
    return token.length >= 2 && hay.includes(token)
  })
})

/** 幂等绑定（仅追加/设定，不解绑）— 用于 @ 自动绑定与一键同步 */
function bindAssetOnShot(sb, asset) {
  if (!sb || !asset) return false
  if (asset.kind === 'scene') {
    const current = sb?.scene_id || sb?.sceneId
    if (current === asset.id) return false
    updateField(sb, 'scene_id', asset.id)
    return true
  }
  if (asset.kind === 'character') {
    const ids = getStoryboardCharacterIds(sb)
    if (ids.includes(asset.id)) return false
    updateField(sb, 'character_ids', [...ids, asset.id])
    return true
  }
  const propIds = getStoryboardPropIds(sb)
  if (propIds.includes(asset.id)) return false
  updateField(sb, 'prop_ids', [...propIds, asset.id])
  return true
}

function syncAllMentionedAssets() {
  const sb = selectedSb.value
  const list = unboundMentionedAssets.value
  if (!sb || !list.length) return
  let nextSceneId = sb.scene_id || sb.sceneId || null
  const nextCharIds = [...getStoryboardCharacterIds(sb)]
  const nextPropIds = [...getStoryboardPropIds(sb)]
  let changed = 0
  for (const a of list) {
    if (a.kind === 'scene' && !nextSceneId) { nextSceneId = a.id; changed++ }
    else if (a.kind === 'character' && !nextCharIds.includes(a.id)) { nextCharIds.push(a.id); changed++ }
    else if (a.kind === 'prop' && !nextPropIds.includes(a.id)) { nextPropIds.push(a.id); changed++ }
  }
  if (!changed) return
  if (nextSceneId !== (sb.scene_id || sb.sceneId || null)) updateField(sb, 'scene_id', nextSceneId)
  if (nextCharIds.length !== getStoryboardCharacterIds(sb).length) updateField(sb, 'character_ids', nextCharIds)
  if (nextPropIds.length !== getStoryboardPropIds(sb).length) updateField(sb, 'prop_ids', nextPropIds)
  toast.success(locale.value.startsWith('zh') ? `已自动补绑 ${changed} 个提及素材` : `Bound ${changed} mentioned asset(s)`)
}

function insertAssetMention(asset) {
  const token = String(asset?.mentionValue || asset?.displayName || '').trim()
  if (!token) return
  promptTextareaRef.value?.insertToken(`@${token}`)
}

function onPromptMentionPick(opt) {
  const sb = selectedSb.value
  if (!sb || !opt?.unbound || !opt?.assetId || !opt?.assetKind) return
  const didBind = bindAssetOnShot(sb, { kind: opt.assetKind, id: opt.assetId })
  if (didBind) {
    toast.success(locale.value.startsWith('zh')
      ? `已自动绑定「${opt.value}」到当前分镜`
      : `Auto-bound "${opt.value}" to this shot`)
  }
}

// ===== 批量绑定参考素材弹窗（勾选多镜后统一替换场景 / 追加或移除角色与道具） =====
const batchBind = ref({
  open: false,
  saving: false,
  sceneMode: 'keep', // 'keep' | 'clear' | 'set'
  sceneId: null,
  charOps: {}, // { [charId]: 'add' | 'remove' }
  propOps: {}, // { [propId]: 'add' | 'remove' }
})
const batchBindTargetSbs = computed(() => {
  if (selectedVideoSbIds.value.length) {
    return sbs.value.filter(sb => selectedVideoSbIds.value.includes(sb.id))
  }
  return sbs.value
})
const batchBindSummaryLabel = computed(() => {
  const targets = batchBindTargetSbs.value
  if (!targets.length) return ''
  const nums = targets.map(sb => {
    const idx = sbs.value.findIndex(item => item.id === sb.id)
    return `#${String(idx + 1).padStart(2, '0')}`
  })
  return nums.length <= 5 ? nums.join('、') : `${nums.slice(0, 4).join('、')} 等`
})
const hasBatchBindChanges = computed(() =>
  batchBind.value.sceneMode !== 'keep'
  || Object.keys(batchBind.value.charOps).length > 0
  || Object.keys(batchBind.value.propOps).length > 0
)
function openBatchBindModal() {
  batchBind.value = {
    open: true,
    saving: false,
    sceneMode: 'keep',
    sceneId: null,
    charOps: {},
    propOps: {},
  }
}
function cycleBatchBindOp(bucket, id) {
  const map = { ...batchBind.value[bucket] }
  const cur = map[id]
  if (!cur) map[id] = 'add'
  else if (cur === 'add') map[id] = 'remove'
  else delete map[id]
  batchBind.value[bucket] = map
}
async function applyBatchBind() {
  const targets = batchBindTargetSbs.value
  if (!targets.length || !hasBatchBindChanges.value) return
  batchBind.value.saving = true
  try {
    const { sceneMode, sceneId, charOps, propOps } = batchBind.value
    const charAdd = Object.entries(charOps).filter(([, v]) => v === 'add').map(([k]) => Number(k))
    const charRem = new Set(Object.entries(charOps).filter(([, v]) => v === 'remove').map(([k]) => Number(k)))
    const propAdd = Object.entries(propOps).filter(([, v]) => v === 'add').map(([k]) => Number(k))
    const propRem = new Set(Object.entries(propOps).filter(([, v]) => v === 'remove').map(([k]) => Number(k)))

    await Promise.all(targets.map(sb => {
      const payload = {}
      if (sceneMode === 'clear') {
        payload.scene_id = null
        sb.scene_id = null
        sb.sceneId = null
      } else if (sceneMode === 'set' && sceneId != null) {
        payload.scene_id = sceneId
        sb.scene_id = sceneId
        sb.sceneId = sceneId
      }
      if (charAdd.length || charRem.size) {
        const cur = getStoryboardCharacterIds(sb).filter(id => !charRem.has(Number(id)))
        const next = [...new Set([...cur, ...charAdd])]
        payload.character_ids = next
        sb.character_ids = next
        sb.characterIds = next
      }
      if (propAdd.length || propRem.size) {
        const cur = getStoryboardPropIds(sb).filter(id => !propRem.has(Number(id)))
        const next = [...new Set([...cur, ...propAdd])]
        payload.prop_ids = next
        sb.prop_ids = next
        sb.propIds = next
      }
      return Object.keys(payload).length ? storyboardAPI.update(sb.id, payload) : Promise.resolve()
    }))
    batchBind.value.open = false
    toast.success(locale.value.startsWith('zh')
      ? `已更新 ${targets.length} 个分镜的参考素材绑定`
      : `Updated bindings on ${targets.length} shot(s)`)
  } catch (e) {
    toastError(e)
  } finally {
    batchBind.value.saving = false
  }
}

// 右侧面板切换绑定：场景单选（切换/解绑），角色/道具多选（kind code 判断，不依赖显示文案）
function toggleShotBind(sb, asset) {
  if (asset.kind === 'scene') {
    const current = sb?.scene_id || sb?.sceneId
    updateField(sb, 'scene_id', current === asset.id ? null : asset.id)
    return
  }
  if (asset.kind === 'character') {
    toggleStoryboardCharacter(sb, asset.id)
    return
  }
  toggleStoryboardProp(sb, asset.id)
}

// 视频提示词 @ 引用候选：已绑定优先，未绑定资产也可直接 @ 补全并自动绑定到本分镜
const mentionOptions = computed(() => {
  const sb = selectedSb.value
  if (!sb) return []
  const boundCharIds = new Set(getStoryboardCharacterIds(sb))
  const boundPropIds = new Set(getStoryboardPropIds(sb))
  const boundSceneId = sb?.scene_id || sb?.sceneId || null
  const unboundLabel = locale.value.startsWith('zh') ? '选中即绑' : 'Auto-bind'

  const charOpts = [...visualChars.value]
    .sort((a, b) => Number(boundCharIds.has(b.id)) - Number(boundCharIds.has(a.id)))
    .map(c => {
      const resolved = resolveCharacterForStoryboard(sb, c)
      const isBound = boundCharIds.has(c.id)
      return {
        label: resolved.stylingName ? `${c.name} · ${resolved.stylingName}` : c.name,
        value: c.name,
        kind: 'character',
        assetKind: 'character',
        assetId: c.id,
        unbound: !isBound,
        unboundLabel,
        group: t('common.role'),
        image: thumbOf(assetImageSrc({ imageUrl: resolved.imageUrl })),
      }
    })

  const voiceOpts = visualChars.value
    .filter(c => c.voice_audio_url || c.voiceAudioUrl)
    .map(c => ({
      label: c.name,
      value: c.name,
      aliases: [`${c.name}音色`],
      trigger: '#',
      kind: 'voice',
      assetKind: 'character',
      assetId: c.id,
      unbound: !boundCharIds.has(c.id),
      unboundLabel,
      group: t('characterVoice.title'),
    }))

  const sceneOpts = [...scenes.value]
    .sort((a, b) => Number(b.id === boundSceneId) - Number(a.id === boundSceneId))
    .map(scene => ({
      label: `${scene.location} · ${scene.time || t('episode.asset.noTime')}`,
      value: scene.location,
      kind: 'scene',
      assetKind: 'scene',
      assetId: scene.id,
      unbound: scene.id !== boundSceneId,
      unboundLabel,
      group: t('common.scene'),
      image: thumbOf(assetImageSrc(scene)),
    }))

  const propOpts = [...propItems.value]
    .sort((a, b) => Number(boundPropIds.has(b.id)) - Number(boundPropIds.has(a.id)))
    .map(p => ({
      label: p.name,
      value: p.name,
      kind: 'prop',
      assetKind: 'prop',
      assetId: p.id,
      unbound: !boundPropIds.has(p.id),
      unboundLabel,
      group: t('common.prop'),
      image: thumbOf(assetImageSrc(p)),
    }))

  return [...charOpts, ...voiceOpts, ...sceneOpts, ...propOpts]
})

// 按参考图顺序（场景图在前、角色图居中、道具图在后）为 @名字 建立索引映射，供视频提示词引用替换
function getShotReferenceIndexMap(sb) {
  const ordered = []
  const seen = new Set()
  const push = (name, url) => {
    if (!url || seen.has(url) || ordered.length >= refImageLimit.value) return
    seen.add(url)
    ordered.push({ name, imageUrl: url })
  }
  const scene = getStoryboardScene(sb)
  push(scene?.location || '', scene?.image_url || scene?.imageUrl)
  for (const char of getStoryboardCharacters(sb)) {
    push(char.name || '', resolveCharacterForStoryboard(sb, char).imageUrl)
  }
  for (const prop of getStoryboardProps(sb)) {
    push(prop.name || '', prop?.image_url || prop?.imageUrl)
  }
  const nameToIndex = {}
  ordered.forEach((a, i) => { if (a.name && !(a.name in nameToIndex)) nameToIndex[a.name] = i + 1 })
  return nameToIndex
}

// 将视频提示词里的 @名字 替换为 @图片N名字（N 为参考图序号，1 起），生成时使用
function resolveVideoPromptRefs(sb) {
  const prompt = sb.video_prompt || sb.videoPrompt || ''
  const map = getShotReferenceIndexMap(sb)
  const names = Object.keys(map).sort((a, b) => b.length - a.length)
  if (!names.length) return prompt
  return prompt.replace(/@([^\s@#]+)/g, (m, raw) => {
    for (const name of names) {
      if (raw.startsWith(name)) {
        return `@图片${map[name]}${name}${raw.slice(name.length)}`
      }
    }
    return m
  })
}

// 分镜时长（视频生成参数区直接编辑并保存到分镜）：
// 统一限制 2-30s，列表/批量/单次生成统一读取该值；超出厂商支持范围由后端适配器收敛
function onVideoDurationChange(e) {
  const sb = selectedSb.value
  if (!sb) return
  if (episodeDurationLocked.value) return
  const min = minVideoDuration.value
  const max = maxVideoDuration.value
  let v = Math.round(Number(e.target.value))
  if (!Number.isFinite(v)) v = Number(sb.duration || 10)
  v = Math.min(max, Math.max(min, v))
  e.target.value = v
  updateField(sb, 'duration', v)
}

function pickFile(accept, cb) {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = accept
  input.onchange = () => { const f = input.files?.[0]; if (f) cb(f) }
  input.click()
}

// ===== 资产图片手动上传（角色形象 / 场景图 / 道具图）=====
// 上传类型显示名渲染时求值
const assetUploadLabelMap = computed(() => ({
  character: t('episode.asset.charPortrait'),
  scene: t('episode.asset.sceneImage'),
  prop: t('episode.asset.propImage'),
}))
const uploadingAssetKeys = ref([])
function isUploadingAsset(kind, id) { return uploadingAssetKeys.value.includes(`${kind}:${id}`) }
function uploadCharStylingImage(charId, stylingId) {
  pickFile('image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp', async (file) => {
    const key = `styling:${stylingId}`
    if (!uploadingAssetKeys.value.includes(key)) uploadingAssetKeys.value.push(key)
    try {
      const res = await uploadAPI.image(file)
      await characterAPI.updateStyling(charId, stylingId, { image_url: res.path, local_path: res.path })
      toast.success(t('episode.upload.assetDone', { type: t('episode.asset.charPortrait') }))
      await refresh()
    } catch (e) {
      toastError(e)
    } finally {
      uploadingAssetKeys.value = uploadingAssetKeys.value.filter(k => k !== key)
    }
  })
}
function uploadAssetImage(kind, id) {
  pickFile('image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp', async (file) => {
    const key = `${kind}:${id}`
    if (!uploadingAssetKeys.value.includes(key)) uploadingAssetKeys.value.push(key)
    try {
      const res = await uploadAPI.image(file)
      // 与生图回写保持一致：存相对路径（static/...），前端展示时补前导斜杠
      const payload = { image_url: res.path, local_path: res.path }
      if (kind === 'character') await characterAPI.update(id, payload)
      else if (kind === 'scene') await sceneAPI.update(id, payload)
      else await propAPI.update(id, payload)
      toast.success(t('episode.upload.assetDone', { type: assetUploadLabelMap.value[kind] || '' }))
      await refresh()
    } catch (e) {
      toastError(e)
    } finally {
      uploadingAssetKeys.value = uploadingAssetKeys.value.filter(k => k !== key)
    }
  })
}

// ===== 资产图片「拉取」（供应商已完成但本地没拿到图时重新拉回本地，不重新生成、不扣费）=====
const pullingAssetKeys = ref([])
function isPullingAsset(kind, id) { return pullingAssetKeys.value.includes(`${kind}:${id}`) }
async function pullAssetImage(kind, id) {
  const key = `${kind}:${id}`
  if (pullingAssetKeys.value.includes(key)) return
  pullingAssetKeys.value.push(key)
  try {
    let res
    if (kind === 'character') res = await characterAPI.pullImage(id)
    else if (kind === 'scene') res = await sceneAPI.pullImage(id)
    else res = await propAPI.pullImage(id)
    if (assetDetail.value.open && assetDetail.value.type === kind && assetDetail.value.item?.id === id) {
      const patch = { image_url: res?.image_url, imageUrl: res?.image_url, local_path: res?.local_path, localPath: res?.local_path }
      if (kind === 'scene') patch.status = 'completed'
      Object.assign(assetDetail.value.item, patch)
    }
    toast.success(t('episode.asset.pulled'))
    await refresh()
  } catch (e) {
    toastError(e, { fallback: 'episode.asset.pullFailed' })
  } finally {
    pullingAssetKeys.value = pullingAssetKeys.value.filter(k => k !== key)
  }
}

const productionDialog = ref(null)
const productionRunning = ref(false)
const productionStatus = ref('')
const isCloudPreview = Boolean(import.meta.client && window.huobaoStyles)
const productionLimits = reactive({ limit: 0, maxImages: 20, maxVideos: 6 })
watch(() => drama.value?.title, title => {
  if (title?.includes('莲花重生')) productionLimits.limit = 2
}, { once:true })
let productionAbort
onBeforeUnmount(() => productionAbort?.abort())

function verifyDimensions(width, height, ratio) {
  const [w,h] = ratio.split(':').map(Number)
  if (!height || Math.abs(width / height / (w / h) - 1) > 0.05) throw new Error('媒体文件与项目画幅不符')
}
async function verifyProductionImage(src, ratio) {
  const img = new Image()
  img.src = videoSourceUrl(src)
  await img.decode()
  if (ratio && img.naturalWidth * 9 !== img.naturalHeight * 16) throw new Error('当前九宫格不是 16:9，请先检查旧图，未自动重绘')
}
async function verifyProductionMovie(src, seconds, ratio) {
  const video = document.createElement('video')
  video.preload = 'metadata'
  try {
    await new Promise((resolve,reject) => {
      const timer = setTimeout(() => reject(new Error('读取成片超时')), 30000)
      video.onloadedmetadata = () => { clearTimeout(timer); resolve() }
      video.onerror = () => { clearTimeout(timer); reject(new Error('无法加载成片')) }
      video.src = videoSourceUrl(src)
    })
    verifyDimensions(video.videoWidth, video.videoHeight, ratio)
    if (!Number.isFinite(video.duration) || Math.abs(video.duration - seconds) > Math.max(1,seconds*0.03))
      throw new Error('成片时长异常，请查看导出记录')
  } finally { video.removeAttribute('src'); video.load() }
}
async function startProduction() {
  if (isCloudPreview || window.huobaoStyles || productionRunning.value || !epId.value) return
  const episodeId = epId.value
  productionRunning.value = true
  productionAbort = new AbortController()
  productionStatus.value = '核对配置'
  try {
    if (rn.value) throw new Error('请等待当前剧本任务完成')
    if (![textConfigs,imageConfigs,videoConfigs].every(list => defaultActiveConfig(list.value)))
      throw new Error('请先配置文字、图片、视频服务')
    await ensureScriptsSaved()
    const run = async lock => {
      if (!lock) throw new Error('本集已在其他标签页制作')
      await produceEpisode(api, {
        ...productionLimits, dramaId, episodeId, ratio:dramaAspectRatio.value,
        text:{model:chatModelOverride(),config_id:chatConfigId()},
        image:{model:selectedImageModel(),config_id:selectedImageConfigId()},
        video:{model:selectedVideoModel(),config_id:selectedVideoConfigId()},
        duration:episodeSegmentDuration.value, count:episodeStoryboardCount.value, timing:breakdownConstraintText(),
        narrator:isNarratorCharacter, signal:productionAbort.signal, verifyImage:verifyProductionImage, verifyMovie:verifyProductionMovie,
        progress:message => { productionStatus.value = message },
      })
    }
    if (!navigator.locks) throw new Error('请通过 localhost 或 HTTPS 打开工作台以启用跨标签页防重')
    await navigator.locks.request('huobao-production-' + episodeId, { ifAvailable:true }, run)
    productionStatus.value = '合成完成，已检查画幅和时长'
    await loadExportMerges()
    goSubStep('export:merge')
    productionDialog.value?.close()
    toast.success(productionStatus.value)
  } catch (err) {
    productionStatus.value = productionStatus.value + ' · ' + err.message
    toast.error(err.message)
  } finally {
    productionRunning.value = false
    if (productionDialog.value) await refresh()
  }
}

async function genVid(sb, opts = {}) {
  if (!opts.forceNew && canRecoverVideo(sb.id)) return recoverVideo(sb)
  const latest = latestVideoTask(sb.id)
  const latestGroupFailed = latestVideoGroupTasks(sb.id).some(t => t.status === 'failed')
  const forceNew = opts.forceNew || latest?.status === 'failed' || latestGroupFailed
  if (forceNew && !window.confirm(t('episode.recovery.confirmNew'))) return
  const useGrid = gridChoices.value[sb.id] && gridPath(sb)
  if (useGrid) {
    try { await verifyProductionImage(gridPath(sb), '16:9') }
    catch { return toast.warning('九宫格不是有效的 16:9 横图，未提交视频') }
  }
  const continuation = Boolean(continueShots.value[sb.id] && canContinueShot(sb))
  const params = {
    ...(useGrid ? gridVideoRequest(dramaId, sb, gridPath(sb), dramaAspectRatio.value, continuation) : {
      storyboard_id: sb.id, drama_id: dramaId, continue_previous: continuation,
      prompt: resolveVideoPromptRefs(sb), duration:Number(sb.duration || 10), aspect_ratio:dramaAspectRatio.value,
      generate_audio:true, reference_image_urls:getShotReferenceImages(sb),
    }),
    model: selectedVideoModel(),
    config_id: selectedVideoConfigId(),
  }
  if (!params.prompt && !params.reference_image_urls.length) {
    toast.error(t('episode.vid.needRefOrPrompt'))
    return
  }
  try {
    delete failedVideoMessages.value[sb.id]
    if (!isPendingVideo(sb.id)) pendingVideoIds.value.push(sb.id)
    const generation = await taskAPI.generate({ type: 'video', ...params, force_new: !!forceNew })
    const split = generation?.split
    if (split && Number(split.part_count) > 1) {
      if (!opts.silent) toast.success(t('episode.vid.splitStarted', { n: split.part_count }))
      await refresh()
      pollVideoGroup(split, sb.id)
      return
    }
    if (!opts.silent) toast.success(t('episode.vid.generating'))
    await refresh()
    pollVideoGeneration(generation?.id, sb.id)
  } catch (e) {
    pendingVideoIds.value = pendingVideoIds.value.filter(item => item !== sb.id)
    failedVideoMessages.value = {
      ...failedVideoMessages.value,
      [sb.id]: e.message || t('episode.vid.genFailed'),
    }
    toastError(e, { fallback: 'episode.vid.genFailed' })
  }
}
async function pollVideoGeneration(generationId, storyboardId) {
  if (!generationId) {
    watchAsyncResult(() => {
      const target = sbs.value.find(s => s.id === storyboardId)
      const done = !!(target?.video_url || target?.videoUrl)
      if (done) pendingVideoIds.value = pendingVideoIds.value.filter(item => item !== storyboardId)
      return done
    }, 60, 4000, () => {
      // 4 分钟还没出来：清掉 pending（#136）
      pendingVideoIds.value = pendingVideoIds.value.filter(item => item !== storyboardId)
    })
    return
  }
  for (let i = 0; i < 120; i++) {
    await sleep(4000)
    try {
      const res = await taskAPI.get(generationId)
      await refresh()
      if (res?.status === 'completed') {
        pendingVideoIds.value = pendingVideoIds.value.filter(item => item !== storyboardId)
        delete failedVideoMessages.value[storyboardId]
        toast.success(t('episode.vid.genDone'))
        return
      }
      if (res?.status === 'failed') {
        pendingVideoIds.value = pendingVideoIds.value.filter(item => item !== storyboardId)
        const errMsg = res?.error_msg || res?.errorMsg || t('episode.vid.genFailed')
        failedVideoMessages.value = {
          ...failedVideoMessages.value,
          [storyboardId]: errMsg,
        }
        toastError(errMsg, { fallback: 'episode.vid.genFailed' })
        return
      }
    } catch {}
  }
  // 页面等待结束不代表上游失败；后续由任务列表轮询继续跟踪。
  await loadGenTasks()
}
// 分段生成：轮询同组各段任务；任一段失败则报错待恢复，全部完成由后端自动拼接写回分镜 video_url
async function pollVideoGroup(split, storyboardId) {
  const taskIds = Array.isArray(split?.task_ids) ? split.task_ids : []
  const total = Number(split?.part_count) || taskIds.length || 1
  const finishDone = async () => {
    pendingVideoIds.value = pendingVideoIds.value.filter(item => item !== storyboardId)
    delete failedVideoMessages.value[storyboardId]
    await refresh()
    toast.success(t('episode.vid.splitDone'))
  }
  for (let i = 0; i < 180; i++) {
    await sleep(4000)
    try {
      const target = sbs.value.find(s => s.id === storyboardId)
      if (target && (target.video_url || target.videoUrl)) {
        await finishDone()
        return
      }
      const statuses = await Promise.all(taskIds.map(id => taskAPI.get(id).catch(() => null)))
      const failedIdx = statuses.findIndex(r => r?.status === 'failed')
      if (failedIdx >= 0) {
        const failedTask = statuses[failedIdx]
        const errMsg = failedTask?.error_msg || failedTask?.errorMsg || t('episode.vid.genFailed')
        pendingVideoIds.value = pendingVideoIds.value.filter(item => item !== storyboardId)
        failedVideoMessages.value = { ...failedVideoMessages.value, [storyboardId]: errMsg }
        toast.error(t('episode.vid.splitPartFailed', { i: failedIdx + 1, n: total, reason: mapError(errMsg) }))
        await refresh()
        return
      }
      await refresh()
      const fresh = sbs.value.find(s => s.id === storyboardId)
      if (fresh && (fresh.video_url || fresh.videoUrl)) {
        await finishDone()
        return
      }
    } catch {}
  }
  await loadGenTasks()
}
async function doMerge(ids) {
  const storyboardIds = Array.isArray(ids) ? ids : undefined
  if (storyboardIds && !storyboardIds.length) {
    toast.error(t('episode.export.selectFirst'))
    return
  }
  try {
    await mergeAPI.merge(epId.value, storyboardIds, burnSubtitlesOnMerge.value)
    toast.success(t('episode.export.mergingToast'))
  } catch (e) {
    toastError(e, { fallback: 'episode.export.mergeFailed' })
    return
  }
  stopMergePolling()
  mergePollTimer = setInterval(async () => {
    if (isUnmounted) { stopMergePolling(); return }
    try { mergeData.value = await mergeAPI.status(epId.value) } catch {}
    if (isUnmounted) { stopMergePolling(); return }
    if (mergeData.value?.status === 'completed' || mergeData.value?.status === 'failed') {
      stopMergePolling()
      if (mergeData.value.status === 'completed') {
        toast.success(t('episode.export.mergeDone'))
        loadExportMerges()
      } else {
        toastError(mergeData.value?.error_msg || mergeData.value?.errorMsg, { fallback: 'episode.export.mergeFailed' })
      }
    }
  }, 3000)
}
async function loadConfigs() {
  try {
    // 一次拉取全量 AI 配置再按 service_type 分组，避免进入工作台并发打 3 次 /ai-configs
    const all = (await aiConfigAPI.list()) || []
    const imgCfgs = all.filter(c => c.service_type === 'image')
    const vidCfgs = all.filter(c => c.service_type === 'video')
    const txtCfgs = all.filter(c => c.service_type === 'text')
    imageConfigs.value = imgCfgs
    videoConfigs.value = vidCfgs
    textConfigs.value = txtCfgs
    const firemuxCfg = all.find(c => isFiremuxConfig(c))
    if (firemuxCfg) void ensureFiremuxPricing(firemuxCfg.base_url)
  } catch (e) { console.error('Failed to load AI configs', e) }
}

onMounted(async () => { await refresh(); loadConfigs(); syncExtractStatus() })

// ===== 应用内引导（工作台）：沿顶栏四步向导走完整创作流 =====
const EPISODE_TOUR = [
  { element: '.studio-topbar', titleKey: 'tour.episode.topbar.title', descKey: 'tour.episode.topbar.desc', popoverSide: 'bottom' },
  { element: '.pipe-section:nth-of-type(1)', titleKey: 'tour.episode.script.title', descKey: 'tour.episode.script.desc', popoverSide: 'right' },
  { element: '.pipe-section:nth-of-type(2)', titleKey: 'tour.episode.assets.title', descKey: 'tour.episode.assets.desc', popoverSide: 'right' },
  { element: '.pipe-section:nth-of-type(2) .pipe-item:last-child', titleKey: 'tour.episode.videos.title', descKey: 'tour.episode.videos.desc', popoverSide: 'right' },
  { element: '.studio-actions .tour-help-btn', titleKey: 'tour.episode.help.title', descKey: 'tour.episode.help.desc', popoverSide: 'bottom', popoverAlign: 'end' },
]
onMounted(() => scheduleTimer(() => autoTour('episode', EPISODE_TOUR, t), 900))
</script>

<style scoped>
.production-dialog { margin:auto; padding:22px; max-width:min(460px,92vw); border:1px solid var(--border); border-radius:16px; color:var(--text-0); background:var(--bg-0); box-shadow:var(--shadow-card) }
.production-dialog::backdrop { background:rgba(10,16,28,.46) }
.production-dialog h2 { font-size:17px }
.production-dialog p { margin:12px 0; line-height:1.65; font-size:13px; color:var(--text-2); overflow-wrap:anywhere }
.production-dialog [role=status] { color:var(--accent); font-weight:600 }
.production-dialog fieldset { border:none; border-radius:10px; background:var(--bg-1); padding:8px 14px }
.production-dialog label, .production-dialog footer { display:flex; align-items:center; justify-content:space-between; gap:12px; font-size:13px; padding:5px 0 }
.production-dialog input { padding:5px 8px; width:72px; background:var(--bg-0); color:inherit; border:1px solid var(--border); border-radius:6px }
.monitor-switch { display:flex; gap:2px; padding:2px; border-radius:8px; background:var(--bg-2) }
.monitor-switch button { border:none; border-radius:6px; padding:4px 9px; cursor:pointer; background:transparent; color:var(--text-2); font-size:12px; font-weight:600 }
.monitor-switch button[aria-pressed=true] { background:var(--accent); color:white }
.sheet-label { color:var(--text-2); font-size:12px; font-variant-numeric:tabular-nums }
.sheet-stage { flex:1 0 180px; display:grid; place-items:center; position:relative; background:#10141c; color:#c1ccde; font-size:13px }
.storyboard-grid-preview { position:absolute; inset:0; display:grid; place-items:center; color:white; cursor:zoom-in }
.storyboard-grid-preview img { position:absolute; inset:0; width:100%; height:100%; object-fit:contain }
@media (max-width: 1100px) { .sheet-stage { flex:0 0 auto; aspect-ratio:16/9; width:100% } }
.grid-tools { display:flex; align-items:center; flex-wrap:wrap; gap:8px; font-size:12px; flex:none; padding:8px 12px }
.grid-tools a {color:var(--accent)}
.grid-tools label {display:flex; gap:4px; align-items:center}
</style>
