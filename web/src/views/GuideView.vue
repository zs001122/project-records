<script setup>
import { navigate } from '../router.js';
import AppIcon from '../components/ui/AppIcon.vue';
import UiBadge from '../components/ui/UiBadge.vue';

const GROUPS = [
  {
    icon: 'report',
    title: '研发过程事实：进平台记录',
    description: '需要被检索、统计和追溯的信息，按板块由负责人填写，支持图片、标签和任务关联。',
    items: [
      ['产品特征', '产品方案、接口约束、依赖项、边界条件与当前风险。'],
      ['设计决策', '为什么这样设计：备选方案、取舍理由、影响范围。'],
      ['问题与处理', '问题现象、定位过程、根因与处理结果。'],
      ['测试结果', '测试范围、环境、结论与遗留问题。'],
      ['评审结论', '评审时间、参与人、结论与待办；阶段 2 起必须引用标准条款。'],
      ['设计变更', '变更内容、原因、影响评估与生效版本。']
    ]
  },
  {
    icon: 'task',
    title: '项目与任务：techexcel 只读镜像',
    description: '项目和任务关系以 techexcel 为准，平台不反向写入。管理员在「角色与功能 → techexcel 导入」上传导出文件。',
    items: [
      ['项目主数据', '编码与名称自动进入平台，六类负责人在平台内配置。'],
      ['任务镜像', '只读展示，支持按状态、负责人、关键词筛选；记录可关联任务。'],
      ['导入窗口', '默认导入 2025 年起有工时记录的任务和全部未完成任务，可在处理规则中调整。'],
      ['部门桶', '硬件共享平台、工业设计部等非编码桶默认不导入为项目。']
    ]
  },
  {
    icon: 'link',
    title: '滚动跟进信息：留在表格，平台只登记链接',
    description: '进度表、问题跟踪表、物料清单等持续更新的共享表格不迁入平台，避免两处维护。',
    items: [
      ['登记方式', '项目详情 →「表格链接」页签，登记名称、链接、负责人和备注。'],
      ['使用方式', '点击「打开」跳到共享表格；平台只保留登记信息，不同步表格内容。'],
      ['权限', '项目内可写成员和项目经理可以登记、编辑和删除。']
    ]
  },
  {
    icon: 'inbox',
    title: '企微群记录：应用端采集，平台确认后入库',
    description: '企微工作台入口、机器人回调、群与项目绑定由应用端负责，平台只提供消息接收接口与「待归类」确认流程。',
    items: [
      ['当前状态', '平台侧接口排在优先级 6，先用模拟消息验证，应用端就绪后联调。'],
      ['入库规则', '消息先进入「待归类」，由有项目写入资格的成员确认板块、类型和任务后生成正式记录。'],
      ['入口统一', '所有入口以企业微信为准，平台页面保持同一套功能与权限。']
    ]
  }
];
</script>

<template>
  <div>
    <div class="workspace-hero">
      <div>
        <div class="eyebrow">COLLECTION GUIDE</div>
        <h1>采集范围指引</h1>
        <p class="hero-description">哪些信息进平台、哪些留在表格、项目任务从哪里来。遵循这一份口径，避免同一信息在两个地方维护。</p>
      </div>
      <div class="page-head-actions">
        <button class="btn" @click="navigate({ name: 'projects' })"><AppIcon name="folder" :size="14" /> 去项目工作台</button>
      </div>
    </div>

    <div class="guide-grid">
      <section v-for="group in GROUPS" :key="group.title" class="panel guide-card">
        <div class="guide-card-head">
          <span class="guide-icon"><AppIcon :name="group.icon" :size="18" /></span>
          <div>
            <h3>{{ group.title }}</h3>
            <p class="muted">{{ group.description }}</p>
          </div>
        </div>
        <div class="guide-items">
          <div v-for="[label, text] in group.items" :key="label" class="guide-item">
            <UiBadge tone="blue">{{ label }}</UiBadge>
            <span>{{ text }}</span>
          </div>
        </div>
      </section>
    </div>

    <section class="panel">
      <div class="panel-head">
        <div>
          <h3>权限与功能开关</h3>
          <p class="muted">每种记录类型都有独立开关，管理员可按项目或按用户关闭。</p>
        </div>
      </div>
      <div class="guide-items">
        <div class="guide-item"><UiBadge tone="green">板块授权</UiBadge><span>负责人只能填写自己板块；项目经理和产品经理可追加任意板块。</span></div>
        <div class="guide-item"><UiBadge tone="amber">关闭类型</UiBadge><span>「角色与功能 → 功能开关」关闭某类型后，该类型的填写入口消失，接口返回 403「功能未开放」。</span></div>
        <div class="guide-item"><UiBadge tone="gray">知识经验</UiBadge><span>归阶段 3，当前保持关闭；评审标准库和开放接口分别排在优先级 3 和 4。</span></div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.guide-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; }
.guide-card-head { display: flex; gap: 12px; margin-bottom: 14px; }
.guide-card-head h3 { margin: 0 0 6px; font-size: 15px; }
.guide-icon { display: grid; flex: 0 0 36px; width: 36px; height: 36px; place-items: center; border-radius: 10px; background: var(--primary-soft); color: var(--primary); }
.guide-items { display: flex; flex-direction: column; gap: 10px; }
.guide-item { display: flex; align-items: flex-start; gap: 10px; color: #46586f; font-size: 12px; line-height: 1.75; }
.guide-item .ui-badge { flex: 0 0 auto; margin-top: 2px; }
@media (max-width: 900px) { .guide-grid { grid-template-columns: 1fr; } }
</style>
