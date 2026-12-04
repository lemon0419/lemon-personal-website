/* 手势种花 · 三套配色主题
 * 参考《小花仙》的低饱和马卡龙 / 童话绘本配色：
 * 六种元素各有主色，茎叶、花心、光晕成套搭配，避免六种东西糊成一片。
 */
(function (global) {
  'use strict';

  var STORAGE_KEY = 'gesture-garden-theme';

  var THEMES = {
    candy: {
      id: 'candy',
      name: '糖霜花仙',
      tagline: '马卡龙甜系 · 最接近小花仙',
      desc: '樱粉小花、薄荷小草、薰衣草藤蔓、蜜桃花枝、天空蓝蝴蝶，粉嫩但不刺眼。',
      bg: ['#2b1b3d', '#141026'],
      hand: '#FFD9F2',
      tools: {
        pearl:     { stem: '#B6E3C8', leaf: '#A9DFC0', main: '#FFE1F1', accent: '#FFFFFF', glow: '#FF9BC7', extra: '#D9CDFF', body: '#FFF9FC' },
        flower:    { stem: '#82D59A', leaf: '#A9E88C', main: '#FF96C6', accent: '#FFF0F7', glow: '#FF65A8', extra: '#FFC9E2', body: '#FFF8FC', blooms: ['#FF96C6', '#FFD98A', '#FFF4FA'] },
        grass:     { stem: '#8FD46E', leaf: '#C6F28A', main: '#B6E87A', accent: '#F1FFD2', glow: '#7FCB55', extra: '#E4F9A8', body: '#FFFDF0' },
        vine:      { stem: '#8FD3B0', leaf: '#A8E6C8', main: '#B79BFF', accent: '#F2E9FF', glow: '#8F6BFF', extra: '#D9C6FF', body: '#FFFBFF' },
        branch:    { stem: '#A6D486', leaf: '#C8ECA0', main: '#FFB07C', accent: '#FFE9D2', glow: '#FF8B52', extra: '#FFD2A8', body: '#FFF8F0' },
        butterfly: { stem: '#8AD6C8', leaf: '#AEE9D8', main: '#7FD8FF', accent: '#FFE9A8', glow: '#4FC3FF', extra: '#FFA8D0', body: '#FFFDF8' }
      }
    },

    moon: {
      id: 'moon',
      name: '月光秘境',
      tagline: '冷调星辉 · 夜晚发光感',
      desc: '银白珍珠、月光紫花、青玉小草、冰蓝藤蔓、星光金花枝，像夜里会发光的花园。',
      bg: ['#122744', '#07111F'],
      hand: '#C9E8FF',
      tools: {
        pearl:     { stem: '#7FB5C9', leaf: '#A8D5D8', main: '#E8F2FF', accent: '#FFFFFF', glow: '#BBD8FF', extra: '#C9B8FF', body: '#FFFFFF' },
        flower:    { stem: '#6FBFA8', leaf: '#9AD9C4', main: '#A88CFF', accent: '#EFE7FF', glow: '#7B5CFF', extra: '#D2C2FF', body: '#F7F3FF', blooms: ['#A88CFF', '#7FD8FF', '#E8F2FF'] },
        grass:     { stem: '#5FB99F', leaf: '#9AEAD0', main: '#7FE0C4', accent: '#D6FFF2', glow: '#3FC8A8', extra: '#BFF7E8', body: '#F0FFFA' },
        vine:      { stem: '#6CB5B5', leaf: '#97D8D5', main: '#6FC8FF', accent: '#E4F6FF', glow: '#39A9FF', extra: '#A9B8FF', body: '#F4FBFF' },
        branch:    { stem: '#8FB89E', leaf: '#B8DBB4', main: '#FFD98A', accent: '#FFF4D6', glow: '#FFB94F', extra: '#FFE9B8', body: '#FFFAEC' },
        butterfly: { stem: '#8FC6D8', leaf: '#B8E4E8', main: '#C7A6FF', accent: '#FFF0B8', glow: '#9B72FF', extra: '#8FF0E0', body: '#FBF7FF' }
      }
    },

    forest: {
      id: 'forest',
      name: '甜果森林',
      tagline: '暖色绘本 · 果实与花田',
      desc: '奶油珍珠、莓果小花、苹果绿小草、葡萄紫藤蔓、杏橙花枝、向日葵黄蝴蝶。',
      bg: ['#283A24', '#0D1811'],
      hand: '#FFF0C9',
      tools: {
        pearl:     { stem: '#A9C98B', leaf: '#C2DE9A', main: '#FFF0D2', accent: '#FFFFFF', glow: '#FFD68A', extra: '#FFE0B8', body: '#FFFCF2' },
        flower:    { stem: '#8CC77A', leaf: '#B2E08A', main: '#FF8FA3', accent: '#FFF0F0', glow: '#FF5F7E', extra: '#FFC2CD', body: '#FFF7F5', blooms: ['#FF8FA3', '#FFD25E', '#FFF0D2'] },
        grass:     { stem: '#84C76A', leaf: '#C0E884', main: '#9DD96B', accent: '#EEFFC9', glow: '#77BE45', extra: '#DDF3A0', body: '#FBFFF0' },
        vine:      { stem: '#8FC9A0', leaf: '#B6DFA8', main: '#C79BE8', accent: '#F6E8FF', glow: '#A570D8', extra: '#EAC8FF', body: '#FFF9FF' },
        branch:    { stem: '#A8CC7E', leaf: '#CFE6A0', main: '#FF9E6B', accent: '#FFEDD6', glow: '#F57A3C', extra: '#FFD0A8', body: '#FFF8EE' },
        butterfly: { stem: '#92CBA0', leaf: '#BDE6AE', main: '#FFD25E', accent: '#FFF6CC', glow: '#FFB52E', extra: '#FF9EC4', body: '#FFFCED' }
      }
    }
  };

  var ORDER = ['candy', 'moon', 'forest'];

  function resolve(key) {
    if (THEMES[key]) return THEMES[key];
    return THEMES.moon;
  }

  // 预览 iframe 用 ?theme=xxx 覆盖；正式页面用用户挑选后保存的主题
  function getTheme() {
    var query = new URLSearchParams(global.location.search).get('theme');
    if (query && THEMES[query]) return THEMES[query];
    try {
      var saved = global.localStorage.getItem(STORAGE_KEY);
      if (saved && THEMES[saved]) return THEMES[saved];
    } catch (e) { /* 隐私模式下 localStorage 可能不可用 */ }
    return THEMES.moon;
  }

  function setTheme(id) {
    if (!THEMES[id]) return false;
    try { global.localStorage.setItem(STORAGE_KEY, id); } catch (e) { /* 忽略 */ }
    return true;
  }

  global.GardenThemes = {
    themes: THEMES,
    order: ORDER,
    resolve: resolve,
    getTheme: getTheme,
    setTheme: setTheme,
    storageKey: STORAGE_KEY
  };
})(window);
