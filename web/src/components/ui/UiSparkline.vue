<script setup>
import { computed } from 'vue';

const props = defineProps({
  points: { type: Array, default: () => [] },
  height: { type: Number, default: 150 }
});

const WIDTH = 720;
const chart = computed(() => {
  const points = props.points || [];
  const max = Math.max(1, ...points.map(point => Number(point.value) || 0));
  const gap = 4;
  const barWidth = points.length ? Math.max(4, (WIDTH - gap * (points.length - 1)) / points.length) : WIDTH;
  const plotHeight = props.height - 26;
  return points.map((point, index) => {
    const value = Number(point.value) || 0;
    const height = Math.max(value ? 4 : 2, (value / max) * plotHeight);
    return {
      ...point,
      x: index * (barWidth + gap),
      width: barWidth,
      y: plotHeight - height + 6,
      height,
      label: String(point.label || '').slice(5)
    };
  });
});
</script>

<template>
  <svg class="ui-spark" :viewBox="`0 0 ${WIDTH} ${height}`" preserveAspectRatio="none" :style="{ height: `${height}px` }">
    <g v-for="(bar, index) in chart" :key="index">
      <rect class="ui-spark-bar" :x="bar.x" :y="bar.y" :width="bar.width" :height="bar.height" rx="3">
        <title>{{ bar.label }}：{{ bar.value }}</title>
      </rect>
      <text v-if="chart.length <= 14 || index % 3 === 0" :x="bar.x + bar.width / 2" :y="height - 6" text-anchor="middle">{{ bar.label }}</text>
    </g>
    <line v-if="!points.length" x1="0" :y1="height - 20" :x2="WIDTH" :y2="height - 20" stroke="#e4e9f1" />
  </svg>
</template>
