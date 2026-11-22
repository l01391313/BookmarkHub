import BookmarkService from '../utils/services'
import { Setting } from '../utils/setting'
import iconLogo from '../assets/icon.png'
import { OperType, BookmarkInfo, SyncDataInfo, RootBookmarksType } from '../utils/models'
import { Bookmarks } from 'wxt/browser'

interface FlatBookmarkEntry {
    title: string;
    url: string;
    folderPath: string[];
}

interface RootLike {
    id?: string;
    title?: string;
}

interface RootFolderContext {
    roots: Bookmarks.BookmarkTreeNode[];
    map: Record<string, string>;
}

export default defineBackground(() => {

  browser.runtime.onInstalled.addListener(c => {
  });

  let curOperType = OperType.NONE;

  async function notify(title: string, message: string) {
    try {
      await browser.notifications.create({
        type: "basic",
        iconUrl: iconLogo,
        title,
        message
      });
    } catch (error) {
      console.error("notification failed", error);
    }
  }

  browser.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.name === 'upload') {
      curOperType = OperType.SYNC
      uploadBookmarks().catch(e => console.error(e)).then(() => {
        curOperType = OperType.NONE
        browser.action.setBadgeText({ text: "" });
        refreshLocalCount();
        sendResponse(true);
      });
    }
    if (msg.name === 'download') {
      curOperType = OperType.SYNC
      downloadBookmarks().catch(e => console.error(e)).then(() => {
        curOperType = OperType.NONE
        browser.action.setBadgeText({ text: "" });
        refreshLocalCount();
        sendResponse(true);
      });
    }
    if (msg.name === 'mergeToLocal') {
      curOperType = OperType.SYNC
      mergeToLocal().catch(e => console.error(e)).then(() => {
        curOperType = OperType.NONE
        browser.action.setBadgeText({ text: "" });
        refreshLocalCount();
        sendResponse(true);
      });
    }
    if (msg.name === 'mergeToCloud') {
      curOperType = OperType.SYNC
      mergeToCloud().catch(e => console.error(e)).then(() => {
        curOperType = OperType.NONE
        browser.action.setBadgeText({ text: "" });
        refreshLocalCount();
        sendResponse(true);
      });
    }
    // if (msg.name === 'removeAll') {
    //   curOperType = OperType.REMOVE
    //   clearBookmarkTree().then(() => {
    //     curOperType = OperType.NONE
    //     browser.action.setBadgeText({ text: "" });
    //     refreshLocalCount();
    //     sendResponse(true);
    //   });
    // }
    if (msg.name === 'setting') {
      browser.runtime.openOptionsPage().then(() => {
        sendResponse(true);
      });
    }
    if (msg.name === 'refreshCounts') {
      refreshAllCounts().then(() => {
        sendResponse(true);
      });
    }
    return true;
  });
  browser.bookmarks.onCreated.addListener((id, info) => {
    if (curOperType === OperType.NONE) {
      // console.log("onCreated", id, info)
      browser.action.setBadgeText({ text: "!" });
      browser.action.setBadgeBackgroundColor({ color: "#F00" });
      refreshLocalCount();
    }
  });
  browser.bookmarks.onChanged.addListener((id, info) => {
    if (curOperType === OperType.NONE) {
      // console.log("onChanged", id, info)
      browser.action.setBadgeText({ text: "!" });
      browser.action.setBadgeBackgroundColor({ color: "#F00" });
    }
  })
  browser.bookmarks.onMoved.addListener((id, info) => {
    if (curOperType === OperType.NONE) {
      // console.log("onMoved", id, info)
      browser.action.setBadgeText({ text: "!" });
      browser.action.setBadgeBackgroundColor({ color: "#F00" });
    }
  })
  browser.bookmarks.onRemoved.addListener((id, info) => {
    if (curOperType === OperType.NONE) {
      // console.log("onRemoved", id, info)
      browser.action.setBadgeText({ text: "!" });
      browser.action.setBadgeBackgroundColor({ color: "#F00" });
      refreshLocalCount();
    }
  })

  async function uploadBookmarks() {
    try {
      let setting = await Setting.build()
      if (setting.githubToken == '') {
        throw new Error("Gist Token Not Found");
      }
      if (setting.gistID == '') {
        throw new Error("Gist ID Not Found");
      }
      if (setting.gistFileName == '') {
        throw new Error("Gist File Not Found");
      }
      let bookmarks = await getBookmarks();
      let syncdata = new SyncDataInfo();
      syncdata.version = browser.runtime.getManifest().version;
      syncdata.createDate = Date.now();
      syncdata.bookmarks = formatBookmarks(bookmarks);
      syncdata.browser = navigator.userAgent;
      await BookmarkService.update({
        files: {
          [setting.gistFileName]: {
            content: JSON.stringify(syncdata)
          }
        },
        description: setting.gistFileName
      });
      const count = getBookmarkCount(syncdata.bookmarks);
      await browser.storage.local.set({ remoteCount: count });
      if (setting.enableNotify) {
        await notify(browser.i18n.getMessage('uploadBookmarks'), browser.i18n.getMessage('success'));
      }

    }
    catch (error: any) {
      console.error(error);
      await notify(browser.i18n.getMessage('uploadBookmarks'), `${browser.i18n.getMessage('error')}：${error.message}`);
    }
  }
  async function downloadBookmarks() {
    try {
      let gist = await BookmarkService.get();
      let setting = await Setting.build()
      if (gist) {
        let syncdata: SyncDataInfo = JSON.parse(gist);
        if (syncdata.bookmarks == undefined || syncdata.bookmarks.length == 0) {
          if (setting.enableNotify) {
            await notify(browser.i18n.getMessage('downloadBookmarks'), `${browser.i18n.getMessage('error')}：Gist File ${setting.gistFileName} is NULL`);
          }
          return;
        }
        // Resolve the local root folders before touching anything, so a failed
        // lookup cannot leave the user with an emptied bookmark tree.
        let rootContext = await getRootFolderContext();
        await clearBookmarkTree();
        let result = await createBookmarkTree(syncdata.bookmarks, rootContext);
        if (result.failed > 0 && result.created === 0) {
          throw new Error(`Failed to create bookmarks (${result.failed} errors)`);
        }
        const count = getBookmarkCount(syncdata.bookmarks);
        await browser.storage.local.set({ remoteCount: count });
        if (setting.enableNotify) {
          await notify(browser.i18n.getMessage('downloadBookmarks'), browser.i18n.getMessage('success'));
        }
      }
      else {
        await notify(browser.i18n.getMessage('downloadBookmarks'), `${browser.i18n.getMessage('error')}：Gist File ${setting.gistFileName} Not Found`);
      }
    }
    catch (error: any) {
      console.error(error);
      await notify(browser.i18n.getMessage('downloadBookmarks'), `${browser.i18n.getMessage('error')}：${error.message}`);
    }
  }

  async function getBookmarks() {
    let bookmarkTree: BookmarkInfo[] = await browser.bookmarks.getTree();
    return bookmarkTree;
  }

  async function clearBookmarkTree() {
    try {
      let setting = await Setting.build()
      if (setting.githubToken == '') {
        throw new Error("Gist Token Not Found");
      }
      if (setting.gistID == '') {
        throw new Error("Gist ID Not Found");
      }
      if (setting.gistFileName == '') {
        throw new Error("Gist File Not Found");
      }
      let bookmarks = await getBookmarks();
      let tempNodes: BookmarkInfo[] = [];
      bookmarks[0].children?.forEach(c => {
        c.children?.forEach(d => {
          tempNodes.push(d)
        })
      });
      if (tempNodes.length > 0) {
        for (let node of tempNodes) {
          if (node.id) {
            try {
              await browser.bookmarks.removeTree(node.id)
            } catch (removeError) {
              console.error("remove bookmark failed", node.id, removeError);
            }
          }
        }
      }
      // if (curOperType === OperType.REMOVE && setting.enableNotify) {
      //   await browser.notifications.create({
      //     type: "basic",
      //     iconUrl: iconLogo,
      //     title: browser.i18n.getMessage('removeAllBookmarks'),
      //     message: browser.i18n.getMessage('success')
      //   });
      // }
    }
    catch (error: any) {
      console.error(error);
      // await browser.notifications.create({
      //   type: "basic",
      //   iconUrl: iconLogo,
      //   title: browser.i18n.getMessage('removeAllBookmarks'),
      //   message: `${browser.i18n.getMessage('error')}：${error.message}`
      // });
    }
  }

  async function createBookmarkTree(bookmarkList: BookmarkInfo[] | undefined, rootContext: RootFolderContext): Promise<{ created: number, failed: number }> {
    let created = 0;
    let failed = 0;
    if (bookmarkList == null) {
      return { created, failed };
    }
    for (let i = 0; i < bookmarkList.length; i++) {
      let node = bookmarkList[i];
      let rootName = canonicalRootTitle(node.title);
      if (rootName) {
        let parentId = resolveRootId(rootContext, rootName);
        if (parentId) {
          node.children?.forEach(c => c.parentId = parentId);
          let result = await createBookmarkTree(node.children, rootContext);
          created += result.created;
          failed += result.failed;
        } else {
          console.error(`Root folder not found: ${rootName}`);
          failed += getBookmarkCount(node.children);
        }
        continue;
      }

      let res: Bookmarks.BookmarkTreeNode = { id: '', title: '' };
      try {
        /* 处理firefox中创建 chrome://chrome-urls/ 格式的书签会报错的问题 */
        res = await browser.bookmarks.create({
          parentId: node.parentId,
          title: node.title,
          url: node.url
        });
        created++;
      } catch (err) {
        failed++;
        console.error(node, err);
      }
      if (res.id && node.children && node.children.length > 0) {
        node.children.forEach(c => c.parentId = res.id);
        let result = await createBookmarkTree(node.children, rootContext);
        created += result.created;
        failed += result.failed;
      }
    }
    return { created, failed };
  }

  function getBookmarkCount(bookmarkList: BookmarkInfo[] | undefined) {
    let count = 0;
    if (bookmarkList) {
      bookmarkList.forEach(c => {
        if (c.url) {
          count = count + 1;
        }
        else {
          count = count + getBookmarkCount(c.children);
        }
      });
    }
    return count;
  }

  async function refreshLocalCount() {
    let bookmarkList = await getBookmarks();
    const count = getBookmarkCount(bookmarkList);
    await browser.storage.local.set({ localCount: count });
  }

  async function refreshAllCounts() {
    await refreshLocalCount();
    try {
      let setting = await Setting.build();
      if (setting.githubToken && setting.gistID) {
        let gist = await BookmarkService.get();
        if (gist) {
          let syncdata: SyncDataInfo = JSON.parse(gist);
          const count = getBookmarkCount(syncdata.bookmarks);
          await browser.storage.local.set({ remoteCount: count });
        }
      }
    } catch (e) {
      console.error("refreshAllCounts remote failed:", e);
    }
  }


  function canonicalRootTitle(title?: string): RootBookmarksType | undefined {
    switch (title) {
      case RootBookmarksType.MenuFolder:
        return RootBookmarksType.MenuFolder;
      case RootBookmarksType.ToolbarFolder:
        return RootBookmarksType.ToolbarFolder;
      case RootBookmarksType.UnfiledFolder:
        return RootBookmarksType.UnfiledFolder;
      case RootBookmarksType.MobileFolder:
        return RootBookmarksType.MobileFolder;
      default:
        return undefined;
    }
  }

  /*
   * Chromium does not guarantee the permanent folder IDs ("1", "2", "3").
   * Older builds use them, but newer builds allocate arbitrary IDs, and
   * Chromium-based forks may differ too. Resolve the permanent folders from
   * the tree shape instead: Firefox exposes stable IDs, Chromium always keeps
   * the local bookmark bar / other bookmarks / mobile bookmarks first and in
   * that order. Known IDs and titles are still preferred when present.
   */
  function buildRootTypeMap(roots: RootLike[]): Record<string, string> {
    let map: Record<string, string> = {};
    const assign = (name: RootBookmarksType, id?: string) => {
      if (id && !map[name]) {
        map[name] = id;
      }
    };
    let isFirefox = roots.some(r =>
      r.id === "root________"
      || r.id === "menu________"
      || r.id === "toolbar_____"
      || r.id === "unfiled_____"
      || r.id === "mobile______");

    for (let root of roots) {
      switch (root.id) {
        case "menu________":
          assign(RootBookmarksType.MenuFolder, root.id);
          break;
        case "toolbar_____":
          assign(RootBookmarksType.ToolbarFolder, root.id);
          break;
        case "unfiled_____":
          assign(RootBookmarksType.UnfiledFolder, root.id);
          break;
        case "mobile______":
          assign(RootBookmarksType.MobileFolder, root.id);
          break;
        case "1":
          assign(RootBookmarksType.ToolbarFolder, root.id);
          break;
        case "2":
          assign(RootBookmarksType.UnfiledFolder, root.id);
          assign(RootBookmarksType.MenuFolder, root.id);
          break;
        case "3":
          assign(RootBookmarksType.MobileFolder, root.id);
          break;
      }
    }

    if (!isFirefox) {
      if (roots[0]) {
        assign(RootBookmarksType.ToolbarFolder, roots[0].id);
      }
      if (roots[1]) {
        assign(RootBookmarksType.UnfiledFolder, roots[1].id);
        assign(RootBookmarksType.MenuFolder, roots[1].id);
      }
      if (roots[2]) {
        assign(RootBookmarksType.MobileFolder, roots[2].id);
      }
    }

    for (let root of roots) {
      let name = canonicalRootTitle(root.title);
      if (name) {
        assign(name, root.id);
      }
    }
    if (!map[RootBookmarksType.MenuFolder] && map[RootBookmarksType.UnfiledFolder]) {
      map[RootBookmarksType.MenuFolder] = map[RootBookmarksType.UnfiledFolder];
    }
    return map;
  }

  function typeByRootId(roots: RootLike[]): Record<string, RootBookmarksType> {
    let map = buildRootTypeMap(roots);
    let reverse: Record<string, RootBookmarksType> = {};
    // UnfiledFolder last so it wins when Chromium shares one folder for
    // "menu" and "other" bookmarks.
    let order = [
      RootBookmarksType.MenuFolder,
      RootBookmarksType.ToolbarFolder,
      RootBookmarksType.MobileFolder,
      RootBookmarksType.UnfiledFolder
    ];
    for (let name of order) {
      let id = map[name];
      if (id) {
        reverse[id] = name;
      }
    }
    return reverse;
  }

  function makeRootFolderContext(tree: { children?: RootLike[] }[]): RootFolderContext {
    let roots = (tree[0]?.children ?? []) as Bookmarks.BookmarkTreeNode[];
    return {
      roots: roots,
      map: buildRootTypeMap(roots)
    };
  }

  async function getRootFolderContext(): Promise<RootFolderContext> {
    let tree = await browser.bookmarks.getTree();
    return makeRootFolderContext(tree);
  }

  function resolveRootId(context: RootFolderContext, rootName: string): string | undefined {
    let id = context.map[rootName];
    if (id) {
      return id;
    }
    let byTitle = context.roots.find(r => r.title === rootName);
    if (byTitle) {
      return byTitle.id;
    }
    return context.map[RootBookmarksType.UnfiledFolder]
      || context.map[RootBookmarksType.ToolbarFolder]
      || context.roots[0]?.id;
  }

  function formatBookmarks(bookmarks: BookmarkInfo[]): BookmarkInfo[] | undefined {
    let roots = bookmarks[0]?.children;
    if (roots) {
      let reverse = typeByRootId(roots);
      for (let a of roots) {
        let name = (a.id && reverse[a.id]) || canonicalRootTitle(a.title);
        if (name) {
          a.title = name;
        }
      }
    }

    let a = format(bookmarks[0]);
    return a.children;
  }

  function format(b: BookmarkInfo): BookmarkInfo {
    b.dateAdded = undefined;
    b.dateGroupModified = undefined;
    b.id = undefined;
    b.index = undefined;
    b.parentId = undefined;
    b.type = undefined;
    b.unmodifiable = undefined;
    if (b.children && b.children.length > 0) {
      b.children?.map(c => format(c))
    }
    return b;
  }

  function flattenBookmarkTree(bookmarks: BookmarkInfo[], folderPath: string[] = []): FlatBookmarkEntry[] {
    let result: FlatBookmarkEntry[] = [];
    for (let node of bookmarks) {
      if (node.url) {
        result.push({ title: node.title, url: node.url, folderPath: [...folderPath] });
      }
      if (node.children && node.children.length > 0) {
        result.push(...flattenBookmarkTree(node.children, [...folderPath, node.title]));
      }
    }
    return result;
  }

  function buildTreeFromFlatEntries(entries: FlatBookmarkEntry[]): BookmarkInfo[] {
    let rootMap = new Map<string, BookmarkInfo>();
    for (let entry of entries) {
      if (entry.folderPath.length === 0) {
        if (!rootMap.has("_root")) {
          rootMap.set("_root", { title: "root", children: [] });
        }
        rootMap.get("_root")!.children!.push({ title: entry.title, url: entry.url });
      } else {
        let rootName = entry.folderPath[0];
        if (!rootMap.has(rootName)) {
          rootMap.set(rootName, { title: rootName, children: [] });
        }
        let currentFolder = rootMap.get(rootName)!;
        for (let i = 1; i < entry.folderPath.length; i++) {
          let folderName = entry.folderPath[i];
          let existing = currentFolder.children?.find(c => c.title === folderName && !c.url);
          if (existing) {
            currentFolder = existing;
          } else {
            let newFolder: BookmarkInfo = { title: folderName, children: [] };
            currentFolder.children = currentFolder.children || [];
            currentFolder.children.push(newFolder);
            currentFolder = newFolder;
          }
        }
        currentFolder.children = currentFolder.children || [];
        currentFolder.children.push({ title: entry.title, url: entry.url });
      }
    }
    let result: BookmarkInfo[] = [];
    for (let [key, value] of rootMap) {
      if (key !== "_root") {
        result.push(value);
      } else if (value.children) {
        result.push(...value.children);
      }
    }
    return result;
  }

  function mergeBookmarkTrees(base: BookmarkInfo[], toMerge: BookmarkInfo[]): BookmarkInfo[] {
    let baseEntries = flattenBookmarkTree(base);
    let mergeEntries = flattenBookmarkTree(toMerge);
    let baseUrls = new Set<string>();
    for (let entry of baseEntries) {
      if (entry.url) baseUrls.add(entry.url);
    }
    for (let entry of mergeEntries) {
      if (entry.url && !baseUrls.has(entry.url)) {
        baseEntries.push(entry);
        baseUrls.add(entry.url);
      }
    }
    return buildTreeFromFlatEntries(baseEntries);
  }

  async function createBookmarkWithPath(folderPath: string[], title: string, url: string, rootContext: RootFolderContext) {
    let rootName = folderPath[0];
    let parentId = resolveRootId(rootContext, rootName);
    if (!parentId) {
      throw new Error(`Root folder not found: ${rootName}`);
    }
    for (let i = 1; i < folderPath.length; i++) {
      let folderName = folderPath[i];
      let children: Bookmarks.BookmarkTreeNode[] = await browser.bookmarks.getChildren(parentId);
      let existing = children.find((c: Bookmarks.BookmarkTreeNode) => c.title === folderName && !c.url);
      if (existing) {
        parentId = existing.id;
      } else {
        let newFolder: Bookmarks.BookmarkTreeNode = await browser.bookmarks.create({ parentId: parentId, title: folderName });
        parentId = newFolder.id;
      }
    }
    await browser.bookmarks.create({ parentId: parentId, title: title, url: url });
  }

  async function mergeToLocal() {
    try {
      let setting = await Setting.build()
      if (setting.githubToken == '') {
        throw new Error("Gist Token Not Found");
      }
      if (setting.gistID == '') {
        throw new Error("Gist ID Not Found");
      }
      if (setting.gistFileName == '') {
        throw new Error("Gist File Not Found");
      }
      let gist = await BookmarkService.get();
      if (!gist) {
        if (setting.enableNotify) {
          await notify(browser.i18n.getMessage('mergeToLocal'), `${browser.i18n.getMessage('error')}: Gist file is null`);
        }
        return;
      }
      let syncdata: SyncDataInfo = JSON.parse(gist);
      if (!syncdata.bookmarks || syncdata.bookmarks.length === 0) {
        if (setting.enableNotify) {
          await notify(browser.i18n.getMessage('mergeToLocal'), `${browser.i18n.getMessage('error')}: No remote bookmarks`);
        }
        return;
      }
      let remoteEntries = flattenBookmarkTree(syncdata.bookmarks);
      // Batch-collect all local bookmark URLs instead of per-item search
      let rootContext = await getRootFolderContext();
      let bookmarks = await getBookmarks();
      let localTree = formatBookmarks(bookmarks) || [];
      let localEntries = flattenBookmarkTree(localTree);
      let localUrls = new Set<string>();
      for (let entry of localEntries) {
        if (entry.url) localUrls.add(entry.url);
      }
      let addedCount = 0;
      for (let entry of remoteEntries) {
        if (!entry.url) continue;
        if (!localUrls.has(entry.url)) {
          await createBookmarkWithPath(entry.folderPath, entry.title, entry.url, rootContext);
          addedCount++;
        }
      }
      const count = getBookmarkCount(syncdata.bookmarks);
      await browser.storage.local.set({ remoteCount: count });
      if (setting.enableNotify) {
        await notify(browser.i18n.getMessage('mergeToLocal'), `${browser.i18n.getMessage('success')} (${addedCount})`);
      }
    } catch (error: any) {
      console.error(error);
      await notify(browser.i18n.getMessage('mergeToLocal'), `${browser.i18n.getMessage('error')}: ${error.message}`);
    }
  }

  async function mergeToCloud() {
    try {
      let setting = await Setting.build()
      if (setting.githubToken == '') {
        throw new Error("Gist Token Not Found");
      }
      if (setting.gistID == '') {
        throw new Error("Gist ID Not Found");
      }
      if (setting.gistFileName == '') {
        throw new Error("Gist File Not Found");
      }
      let bookmarks = await getBookmarks();
      let localTree = formatBookmarks(bookmarks) || [];
      let gist = await BookmarkService.get();
      let remoteTree: BookmarkInfo[] = [];
      if (gist) {
        let syncdata: SyncDataInfo = JSON.parse(gist);
        if (syncdata.bookmarks) {
          remoteTree = syncdata.bookmarks;
        }
      }
      let mergedTree = mergeBookmarkTrees(remoteTree, localTree);
      let syncdata = new SyncDataInfo();
      syncdata.version = browser.runtime.getManifest().version;
      syncdata.createDate = Date.now();
      syncdata.bookmarks = mergedTree;
      syncdata.browser = navigator.userAgent;
      await BookmarkService.update({
        files: {
          [setting.gistFileName]: {
            content: JSON.stringify(syncdata)
          }
        },
        description: setting.gistFileName
      });
      const count = getBookmarkCount(mergedTree);
      await browser.storage.local.set({ remoteCount: count });
      if (setting.enableNotify) {
        await notify(browser.i18n.getMessage('mergeToCloud'), browser.i18n.getMessage('success'));
      }
    } catch (error: any) {
      console.error(error);
      await notify(browser.i18n.getMessage('mergeToCloud'), `${browser.i18n.getMessage('error')}: ${error.message}`);
    }
  }

  ///暂时不启用自动备份
  /*
  async function backupToLocalStorage(bookmarks: BookmarkInfo[]) {
      try {
          let syncdata = new SyncDataInfo();
          syncdata.version = browser.runtime.getManifest().version;
          syncdata.createDate = Date.now();
          syncdata.bookmarks = formatBookmarks(bookmarks);
          syncdata.browser = navigator.userAgent;
          const keyname = 'BookmarkHub_backup_' + Date.now().toString();
          await browser.storage.local.set({ [keyname]: JSON.stringify(syncdata) });
      }
      catch (error:any) {
          console.error(error)
      }
  }
  */

});
