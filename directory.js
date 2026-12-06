(function () {
    const directoryEl = document.getElementById('directory');
    const searchEl = document.getElementById('doc-search');
    const countEl = document.getElementById('doc-count');
    const breadcrumbEl = document.getElementById('breadcrumbs');
    const outlinePanel = document.getElementById('outline-panel');
    const outlineList = document.getElementById('outline-list');
    const outlineEmpty = document.querySelector('.outline-empty');
    const shell = document.getElementById('app-shell');
    const themeToggle = document.getElementById('theme-toggle');
    const paths = new Map();
    const documentPathsByFolder = new Map();

    function setTheme(theme) {
        const isDark = theme === 'dark';
        document.documentElement.dataset.theme = isDark ? 'dark' : 'light';
        themeToggle.textContent = isDark ? '☾' : '☀';
        themeToggle.setAttribute('aria-pressed', String(isDark));
        themeToggle.setAttribute('aria-label', isDark ? '切换浅色主题' : '切换黑夜主题');
        themeToggle.title = isDark ? '切换浅色主题' : '切换黑夜主题';
        document.querySelector('meta[name="theme-color"]').content = isDark ? '#1f2329' : '#f7f8fa';
    }

    setTheme(localStorage.getItem('mdweb-theme') === 'dark' ? 'dark' : 'light');
    themeToggle.addEventListener('click', () => {
        const nextTheme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
        setTheme(nextTheme);
        localStorage.setItem('mdweb-theme', nextTheme);
    });

    function cleanPath(value) {
        const path = value.trim().replace(/\\/g, '/').replace(/^\.\//, '');
        if (!path || path.startsWith('/') || path.split('/').some((part) => part === '..'))
            return null;
        if (!/\.md$/i.test(path))
            return null;
        return path;
    }

    function encodePath(path) {
        return path.split('/').map(encodeURIComponent).join('/');
    }

    function makeTree(files, folderPaths) {
        const root = {folders: new Map(), files: []};
        function folderForPath(path) {
            let folder = root;
            const parts = path.split('/');
            for (let index = 0; index < parts.length; index++) {
                const part = parts[index];
                if (!folder.folders.has(part)) {
                    folder.folders.set(part, {
                        name: part,
                        path: parts.slice(0, index + 1).join('/'),
                        folders: new Map(),
                        files: [],
                    });
                }
                folder = folder.folders.get(part);
            }
            return folder;
        }

        for (const path of folderPaths)
            folderForPath(path).explicit = true;
        for (const path of files) {
            const parts = path.split('/');
            const folder = parts.length > 1 ? folderForPath(parts.slice(0, -1).join('/')) : root;
            folder.files.push({path, name: parts[parts.length - 1]});
        }
        return root;
    }

    function folderSize(folder) {
        let total = folder.files.length;
        for (const child of folder.folders.values())
            total += folderSize(child);
        return total;
    }

    function displayName(fileName) {
        return fileName.replace(/\.md$/i, '').replace(/[-_]+/g, ' ')
            .replace(/(^|\s)\S/g, (letter) => letter.toLocaleUpperCase());
    }

    function updatePageNavigation(path) {
        document.querySelector('.document-pagination')?.remove();

        const separator = path.lastIndexOf('/');
        const folder = separator < 0 ? '' : path.slice(0, separator);
        const siblings = documentPathsByFolder.get(folder);
        if (!siblings)
            return;

        const currentIndex = siblings.indexOf(path);
        if (currentIndex < 0)
            return;

        const navigation = document.createElement('nav');
        navigation.className = 'document-pagination';
        navigation.setAttribute('aria-label', '同一文件夹中的文档');

        function makeButton(direction, targetPath) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'document-pagination-button document-pagination-' + direction;
            button.disabled = !targetPath;
            button.textContent = direction === 'previous' ? '上一页' : '下一页';
            if (targetPath) {
                const targetName = targetPath.slice(targetPath.lastIndexOf('/') + 1);
                button.setAttribute('aria-label',
                    (direction === 'previous' ? '上一页：' : '下一页：') + displayName(targetName));
                button.addEventListener('click', () => {
                    location.hash = '#' + encodePath(targetPath);
                });
            }
            return button;
        }

        navigation.append(
            makeButton('previous', siblings[currentIndex - 1]),
            makeButton('next', siblings[currentIndex + 1]),
        );
        document.getElementById('main').append(navigation);
    }

    let activeContextMenu = null;
    function closeContextMenu() {
        if (!activeContextMenu)
            return;
        activeContextMenu.button.setAttribute('aria-expanded', 'false');
        activeContextMenu.menu.remove();
        activeContextMenu = null;
    }

    function openContextMenu(event, button, actions) {
        event.preventDefault();
        event.stopPropagation();
        if (activeContextMenu && activeContextMenu.button === button) {
            closeContextMenu();
            return;
        }
        closeContextMenu();
        const menu = document.createElement('div');
        menu.className = 'tree-context-menu';
        menu.setAttribute('role', 'menu');
        for (const action of actions) {
            const item = document.createElement('button');
            item.type = 'button';
            item.setAttribute('role', 'menuitem');
            if (action.danger)
                item.classList.add('danger');
            item.textContent = action.label;
            item.addEventListener('click', async () => {
                closeContextMenu();
                try {
                    await action.run();
                } catch (error) {
                    window.alert(error.message);
                }
            });
            menu.append(item);
        }
        document.body.append(menu);
        const left = Math.min(event.clientX, window.innerWidth - menu.offsetWidth - 8);
        const top = Math.min(event.clientY, window.innerHeight - menu.offsetHeight - 8);
        menu.style.left = Math.max(8, left) + 'px';
        menu.style.top = Math.max(8, top) + 'px';
        button.setAttribute('aria-expanded', 'true');
        activeContextMenu = {button, menu};
    }

    document.addEventListener('click', (event) => {
        if (activeContextMenu && !activeContextMenu.menu.contains(event.target) &&
            !activeContextMenu.button.contains(event.target))
            closeContextMenu();
    });
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape')
            closeContextMenu();
    });

    function makeMoreButton(label, actions) {
        const button = document.createElement('button');
        button.className = 'tree-more';
        button.type = 'button';
        button.setAttribute('aria-label', label + '操作');
        button.setAttribute('aria-haspopup', 'menu');
        button.setAttribute('aria-expanded', 'false');
        button.textContent = '···';
        button.addEventListener('click', (event) => openContextMenu(event, button, actions));
        return button;
    }

    function makeList(folder) {
        const list = document.createElement('ul');
        list.className = 'tree-list';

        const folders = Array.from(folder.folders.values())
            .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', {numeric: true}));
        for (const child of folders) {
            const item = document.createElement('li');
            item.className = 'tree-item';
            const details = document.createElement('details');
            details.className = 'tree-folder';
            details.dataset.path = child.path;
            details.dataset.explicit = String(Boolean(child.explicit));
            details.open = true;
            const summary = document.createElement('summary');
            const icon = document.createElement('span');
            icon.className = 'folder-icon';
            icon.setAttribute('aria-hidden', 'true');
            const folderShape = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
            folderShape.setAttribute('viewBox', '0 0 16 16');
            folderShape.setAttribute('focusable', 'false');
            const folderPath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            folderPath.setAttribute('d', 'M2.5 4.75a1 1 0 0 1 1-1h2.8l1.5 1.5h4.7a1 1 0 0 1 1 1v5.25a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1z');
            folderPath.setAttribute('fill', 'none');
            folderPath.setAttribute('stroke', 'currentColor');
            folderPath.setAttribute('stroke-linecap', 'round');
            folderPath.setAttribute('stroke-linejoin', 'round');
            folderPath.setAttribute('stroke-width', '1.4');
            folderShape.append(folderPath);
            icon.append(folderShape);
            const name = document.createElement('span');
            name.className = 'folder-name';
            name.textContent = child.name;
            const count = document.createElement('span');
            count.className = 'folder-count';
            count.textContent = folderSize(child);
            const more = makeMoreButton(child.name, [
                {label: '在此新建文档', run: () =>
                    window.openDocumentEditor('create', child.path + '/new-document.md')},
                {label: '新建子文件夹', run: () =>
                    window.openFolderEditor('create', child.path + '/new-folder')},
                {label: '重命名文件夹', run: () =>
                    window.openFolderEditor('rename', child.path)},
                {label: '删除文件夹', danger: true, run: () =>
                    window.deleteFolder(child.path)},
            ]);
            summary.append(icon, name, count, more);
            details.append(summary, makeList(child));
            item.append(details);
            list.append(item);
        }

        const files = folder.files.slice().sort((a, b) =>
            a.name.localeCompare(b.name, 'zh-CN', {numeric: true}));
        for (const file of files) {
            const item = document.createElement('li');
            item.className = 'tree-item';
            const link = document.createElement('a');
            link.className = 'tree-link';
            link.href = '#' + encodePath(file.path);
            link.dataset.path = file.path;
            const label = document.createElement('span');
            label.className = 'tree-link-label';
            label.textContent = displayName(file.name);
            link.append(label);
            const more = makeMoreButton(label.textContent, [
                {label: '编辑文档', run: () =>
                    window.openDocumentEditor('edit', file.path)},
                {label: '删除文档', danger: true, run: () =>
                    window.deleteDocument(file.path)},
            ]);
            item.classList.add('tree-document-item');
            item.append(link, more);
            list.append(item);
            paths.set(file.path, link);
        }
        return list;
    }

    function applyFilter() {
        const query = searchEl.value.trim().toLocaleLowerCase();
        function visit(list) {
            let visible = 0;
            for (const item of list.children) {
                const link = item.querySelector(':scope > .tree-link');
                if (link) {
                    const match = !query || link.dataset.path.toLocaleLowerCase().includes(query) ||
                        link.textContent.toLocaleLowerCase().includes(query);
                    item.hidden = !match;
                    visible += match ? 1 : 0;
                } else {
                    const details = item.querySelector(':scope > details');
                    const folderMatches = query &&
                        details.dataset.path.toLocaleLowerCase().includes(query);
                    const childVisible = visit(details.querySelector(':scope > .tree-list'));
                    const folderVisible = details.dataset.explicit === 'true' &&
                        (!query || folderMatches);
                    item.hidden = childVisible === 0 && !folderVisible;
                    if (query && (childVisible > 0 || folderMatches))
                        details.open = true;
                    visible += childVisible + (folderVisible && childVisible === 0 ? 1 : 0);
                }
            }
            return visible;
        }
        const root = directoryEl.querySelector('.tree-list');
        if (root)
            visit(root);
    }

    function currentPath() {
        const path = location.hash.slice(1).split('#', 1)[0] || 'index.md';
        try {
            return decodeURIComponent(path);
        } catch (_error) {
            return path;
        }
    }

    function updateCurrent(path) {
        for (const [filePath, link] of paths) {
            const active = filePath === path;
            link.classList.toggle('active', active);
            if (active) {
                link.setAttribute('aria-current', 'page');
                let parent = link.parentElement;
                while (parent && parent !== directoryEl) {
                    if (parent.tagName === 'DETAILS')
                        parent.open = true;
                    parent = parent.parentElement;
                }
            } else {
                link.removeAttribute('aria-current');
            }
        }

        breadcrumbEl.replaceChildren();
        const pieces = path.split('/').filter(Boolean);
        const root = document.createElement('span');
        root.textContent = '全部文档';
        breadcrumbEl.append(root);
        pieces.forEach((piece, index) => {
            const crumb = document.createElement('span');
            crumb.textContent = index === pieces.length - 1 ? displayName(piece) : piece;
            breadcrumbEl.append(crumb);
        });
    }

    function updateOutline() {
        const headings = document.querySelectorAll('#main .content h1, #main .content h2, #main .content h3, #main .content h4');
        outlineList.replaceChildren();
        for (const heading of headings) {
            const link = heading.querySelector(':scope > .link');
            if (!link)
                continue;
            const item = document.createElement('a');
            item.href = link.getAttribute('href');
            item.dataset.level = heading.tagName.slice(1);
            item.textContent = heading.querySelector('.headline')?.textContent || heading.textContent;
            outlineList.append(item);
        }
        outlineEmpty.style.display = headings.length ? 'none' : 'block';
    }

    async function loadDirectory() {
        try {
            const response = await fetch('/api/documents', {cache: 'no-cache'});
            if (!response.ok)
                throw new Error('HTTP ' + response.status);
            const result = await response.json();
            const files = Array.from(new Set(result.documents.map((document) =>
                cleanPath(document.path)).filter(Boolean)));
            const folders = Array.from(new Set((result.folders || []).map((folder) =>
                folder.path).filter(Boolean)));
            if (!files.includes('index.md'))
                files.unshift('index.md');
            documentPathsByFolder.clear();
            for (const path of files) {
                const separator = path.lastIndexOf('/');
                const folder = separator < 0 ? '' : path.slice(0, separator);
                if (!documentPathsByFolder.has(folder))
                    documentPathsByFolder.set(folder, []);
                documentPathsByFolder.get(folder).push(path);
            }
            for (const siblings of documentPathsByFolder.values()) {
                siblings.sort((first, second) =>
                    first.slice(first.lastIndexOf('/') + 1)
                        .localeCompare(second.slice(second.lastIndexOf('/') + 1), 'zh-CN', {numeric: true}));
            }
            countEl.textContent = files.length;
            paths.clear();
            const tree = makeTree(files, folders);
            const list = makeList(tree);
            directoryEl.replaceChildren(list);
            updateCurrent(currentPath());
            applyFilter();
            updatePageNavigation(currentPath());
        } catch (error) {
            console.error('Could not load the document library.', error);
            const message = document.createElement('p');
            message.className = 'directory-message';
            message.textContent = '无法读取文档数据库。请确认服务器已启动并可访问。';
            directoryEl.replaceChildren(message);
        }
    }

    window.reloadDirectory = loadDirectory;
    document.getElementById('create-folder').addEventListener('click', () =>
        window.openFolderEditor('create', 'new-folder'));
    searchEl.addEventListener('input', applyFilter);
    window.addEventListener('hashchange', () => updateCurrent(currentPath()));
    document.addEventListener('markdown-page-loaded', (event) => {
        updateCurrent(event.detail.path);
        updateOutline();
        updatePageNavigation(event.detail.path);
    });

    document.getElementById('outline-toggle').addEventListener('click', (event) => {
        let isOpen;
        if (window.matchMedia('(max-width: 1050px)').matches) {
            isOpen = outlinePanel.classList.toggle('is-open');
        } else {
            isOpen = outlinePanel.classList.toggle('is-collapsed') === false;
        }
        event.currentTarget.setAttribute('aria-expanded', String(isOpen));
    });
    document.getElementById('sidebar-toggle').addEventListener('click', () => {
        const mobile = window.matchMedia('(max-width: 720px)').matches;
        shell.classList.toggle(mobile ? 'mobile-nav-open' : 'sidebar-collapsed');
    });
    document.addEventListener('click', (event) => {
        if (!window.matchMedia('(max-width: 720px)').matches ||
            !shell.classList.contains('mobile-nav-open') ||
            !(event.target instanceof Element) ||
            event.target.closest('#sidebar, #sidebar-toggle'))
            return;
        shell.classList.remove('mobile-nav-open');
    });
    directoryEl.addEventListener('click', (event) => {
        if (event.target.closest('.tree-link') && window.matchMedia('(max-width: 720px)').matches)
            shell.classList.remove('mobile-nav-open');
    });
    searchEl.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
            searchEl.value = '';
            applyFilter();
            searchEl.blur();
        }
    });
    document.addEventListener('keydown', (event) => {
        if (event.key === '/' && !event.target.matches('input, textarea, [contenteditable="true"]')) {
            event.preventDefault();
            searchEl.focus();
        }
    });

    loadDirectory();
})();
