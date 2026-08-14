// ==UserScript==
// @name         X 个人资料默认打开照片（仅一次）
// @namespace    https://x.com/
// @version      1.1.0
// @description  打开 X/Twitter 个人资料时，自动进入媒体页并选择照片一次，之后允许手动切换。
// @author       Codex
// @homepageURL  https://github.com/mudi69/x-media-default-photos
// @supportURL   https://github.com/mudi69/x-media-default-photos/issues
// @downloadURL  https://raw.githubusercontent.com/mudi69/x-media-default-photos/main/x-media-default-photos.user.js
// @updateURL    https://raw.githubusercontent.com/mudi69/x-media-default-photos/main/x-media-default-photos.user.js
// @match        https://x.com/*
// @match        https://twitter.com/*
// @match        https://mobile.twitter.com/*
// @run-at       document-start
// @noframes
// @grant        none
// ==/UserScript==

(() => {
  'use strict';

  // X 是单页应用。从站内其他页面进入个人资料时通常不会刷新网页，
  // 因此脚本覆盖整个站点，但只在个人资料和媒体页执行操作。
  const USERNAME_RE = /^[a-z0-9_]{1,15}$/i;
  const MEDIA_PATH_RE = /^\/([a-z0-9_]{1,15})\/media\/?$/i;
  const RESERVED_ROOTS = new Set([
    'about', 'account', 'compose', 'download', 'explore', 'hashtag',
    'help', 'home', 'i', 'intent', 'jobs', 'login', 'logout',
    'messages', 'notifications', 'privacy', 'search', 'settings',
    'share', 'tos'
  ]);
  const PROFILE_SECTIONS = new Set([
    'about', 'affiliates', 'articles', 'followers', 'followers_you_follow',
    'following', 'highlights', 'likes', 'media', 'reposts',
    'verified_followers', 'with_replies'
  ]);
  const PHOTO_LABELS = new Set([
    'photo', 'photos', "foto", 'fotos', "foto's", 'bilder',
    '照片', '相片', '圖片', '图片', '写真', '画像', '사진',
    'фото', 'фотографии', 'zdjęcia', 'fotografías', 'fotografie',
    'fotografias', 'fotoğraflar', 'ảnh', 'รูปภาพ', 'الصور', 'عکس‌ها'
  ]);

  let currentPath = '';
  let activeProfile = '';
  let routeId = 0;
  let openedMediaThisVisit = false;
  let selectedPhotosThisVisit = false;
  let attemptRunning = false;
  let retryTimer = 0;

  const normalize = (text) => (text || '').replace(/\s+/g, ' ').trim().toLocaleLowerCase();

  const isVisible = (element) => {
    if (!(element instanceof HTMLElement)) return false;
    const style = getComputedStyle(element);
    const rect = element.getBoundingClientRect();
    return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
  };

  const profilePage = (path) => {
    const parts = path.split('/').filter(Boolean);
    if (parts.length < 1 || parts.length > 2) return null;

    const handle = parts[0];
    const username = handle.toLocaleLowerCase();
    if (!USERNAME_RE.test(handle) || RESERVED_ROOTS.has(username)) return null;

    const section = parts[1] ? parts[1].toLocaleLowerCase() : '';
    if (section && !PROFILE_SECTIONS.has(section)) return null;

    return {
      handle,
      username,
      isRoot: parts.length === 1,
      isMedia: section === 'media'
    };
  };

  const mediaTab = () => [...document.querySelectorAll('a[role="tab"][aria-haspopup="menu"][href]')]
    .find((tab) => {
      try {
        return MEDIA_PATH_RE.test(new URL(tab.href, location.href).pathname) && isVisible(tab);
      } catch {
        return false;
      }
    });

  const visibleMediaMenuItems = () => {
    const menus = [...document.querySelectorAll('[role="menu"]')].filter(isVisible);
    for (const menu of menus) {
      const items = [...menu.querySelectorAll('[role="menuitem"]')].filter(isVisible);
      if (items.length === 2) return items;
    }

    // 兼容 X 暂时省略 role="menu" 包装层的页面版本。
    const looseItems = [...document.querySelectorAll('[role="menuitem"]')].filter(isVisible);
    return looseItems.length === 2 ? looseItems : [];
  };

  const findPhotoItem = () => {
    const items = visibleMediaMenuItems();
    const byText = items.find((item) => PHOTO_LABELS.has(normalize(item.textContent)));
    // 当前 X 的媒体菜单固定为两项：第一项是视频，第二项是照片。
    return byText || (items.length === 2 ? items[1] : null);
  };

  const waitFor = async (getValue, timeoutMs = 15000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const value = getValue();
      if (value) return value;
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
    return null;
  };

  const scheduleAttempt = (delay = 80) => {
    if (retryTimer || attemptRunning || selectedPhotosThisVisit || !MEDIA_PATH_RE.test(location.pathname)) return;
    retryTimer = window.setTimeout(() => {
      retryTimer = 0;
      void switchToPhotosOnce(routeId);
    }, delay);
  };

  const switchToPhotosOnce = async (myRouteId) => {
    if (attemptRunning || selectedPhotosThisVisit || myRouteId !== routeId) return;
    attemptRunning = true;

    try {
      const tab = await waitFor(mediaTab);
      if (!tab || myRouteId !== routeId || !MEDIA_PATH_RE.test(location.pathname)) return;

      // 已经选中照片时直接完成，不做多余点击。
      if (PHOTO_LABELS.has(normalize(tab.textContent))) {
        selectedPhotosThisVisit = true;
        return;
      }

      // 菜单可能已经打开；优先复用，避免第一次点击反而关闭菜单。
      let photoItem = findPhotoItem();
      if (!photoItem) {
        tab.click();
        photoItem = await waitFor(findPhotoItem, 4000);
      }

      if (!photoItem || myRouteId !== routeId) return;

      // 在未知语言界面中，点击第二个菜单项仍然会选中照片。
      photoItem.click();
      selectedPhotosThisVisit = true;
    } finally {
      if (myRouteId === routeId) {
        attemptRunning = false;
        if (!selectedPhotosThisVisit) scheduleAttempt(500);
      }
    }
  };

  const checkRoute = () => {
    const path = location.pathname;
    if (path !== currentPath) {
      currentPath = path;
      routeId += 1;
      attemptRunning = false;
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = 0;
      }
    }

    const page = profilePage(path);
    if (!page) {
      activeProfile = '';
      openedMediaThisVisit = false;
      selectedPhotosThisVisit = false;
      return;
    }

    if (page.username !== activeProfile) {
      activeProfile = page.username;
      openedMediaThisVisit = !page.isRoot;
      selectedPhotosThisVisit = page.isMedia && new URLSearchParams(location.search).get('filter') === 'photo';
    }

    // 每次新进入个人主页只自动跳转一次。直接使用 X 自己的照片筛选参数，
    // 可以尽量避免先渲染“帖子”时间线。
    if (page.isRoot && !openedMediaThisVisit) {
      openedMediaThisVisit = true;
      selectedPhotosThisVisit = true;
      const target = new URL(location.href);
      target.pathname = `/${page.handle}/media`;
      target.search = '';
      target.searchParams.set('filter', 'photo');
      target.hash = '';
      location.replace(target.href);
      return;
    }

    if (page.isMedia) {
      openedMediaThisVisit = true;
      scheduleAttempt();
    }
  };

  // MutationObserver 快速响应页面渲染，低频定时检查负责捕获 SPA 路由变化。
  const observePage = () => {
    if (!document.documentElement) {
      setTimeout(observePage, 0);
      return;
    }
    new MutationObserver(checkRoute).observe(document.documentElement, {
      childList: true,
      subtree: true
    });
  };

  observePage();
  window.addEventListener('popstate', checkRoute);
  window.setInterval(checkRoute, 500);
  checkRoute();
})();
