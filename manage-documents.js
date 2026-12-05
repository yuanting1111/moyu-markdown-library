(function () {
    const dialog = document.getElementById('document-editor');
    const form = document.getElementById('document-form');
    const title = document.getElementById('editor-title');
    const pathInput = document.getElementById('document-path');
    const contentInput = document.getElementById('document-content');
    const errorEl = document.getElementById('editor-error');
    const saveButton = document.getElementById('editor-save');
    const folderDialog = document.getElementById('folder-editor');
    const folderForm = document.getElementById('folder-form');
    const folderPathInput = document.getElementById('folder-path');
    const folderTitle = document.getElementById('folder-editor-title');
    const folderErrorEl = document.getElementById('folder-error');
    const folderSaveButton = document.getElementById('folder-save');
    const adminDialog = document.getElementById('admin-dialog');
    const adminForm = document.getElementById('admin-form');
    const adminTokenInput = document.getElementById('admin-token');
    const adminErrorEl = document.getElementById('admin-error');
    const adminSubmitButton = document.getElementById('admin-submit');
    const settingsDialog = document.getElementById('document-settings');
    const settingsMessage = document.getElementById('settings-message');
    const overwriteInput = document.getElementById('settings-overwrite');
    let activePath = 'index.md';
    let editingPath = null;
    let editingFolderPath = null;
    let adminVerified = false;
    let pendingAdminAction = null;

    function encodePath(path) {
        return path.split('/').map(encodeURIComponent).join('/');
    }

    function currentPath() {
        const path = location.hash.slice(1).split('#', 1)[0] || 'index.md';
        try {
            return decodeURIComponent(path);
        } catch (_error) {
            return path;
        }
    }

    function setAdminVerified(verified) {
        adminVerified = verified;
        document.body.classList.toggle('admin-verified', verified);
        document.getElementById('admin-verify').hidden = verified;
        document.getElementById('new-document').hidden = !verified;
        document.getElementById('edit-document').hidden = !verified;
        document.getElementById('delete-document').hidden = !verified;
        const folderButton = document.getElementById('create-folder');
        folderButton.disabled = !verified;
        folderButton.title = verified ? '新建文件夹' : '请先完成管理员验证';
    }

    const article = document.getElementById('main');
    article.addEventListener('selectstart', (event) => {
        if (!adminVerified)
            event.preventDefault();
    });
    document.addEventListener('copy', preventUnverifiedArticleCopy);
    document.addEventListener('cut', preventUnverifiedArticleCopy);

    function preventUnverifiedArticleCopy(event) {
        if (adminVerified)
            return;
        const selection = window.getSelection();
        const selectionIncludesArticle = selection && Array.from(
            {length: selection.rangeCount},
            (_, index) => selection.getRangeAt(index),
        ).some((range) => range.intersectsNode(article));
        if (article.contains(event.target) || selectionIncludesArticle)
            event.preventDefault();
    }

    window.isAdminVerified = () => adminVerified;

    function runAdminAction(action) {
        if (!action)
            return;
        try {
            const result = action();
            if (result && typeof result.catch === 'function')
                result.catch((error) => window.alert(error.message));
        } catch (error) {
            window.alert(error.message);
        }
    }

    function requestAdmin(action) {
        if (adminVerified) {
            runAdminAction(action);
            return;
        }
        pendingAdminAction = action || null;
        adminErrorEl.textContent = '';
        adminSubmitButton.disabled = false;
        adminTokenInput.value = '';
        adminDialog.showModal();
        adminTokenInput.focus();
    }

    async function verifyToken(token) {
        const response = await fetch('/api/admin/verify', {
            method: 'POST',
            headers: {'X-Admin-Token': token},
        });
        const result = await response.json();
        if (!response.ok) {
            const error = new Error(result && result.error ? result.error : '管理员验证失败。');
            error.status = response.status;
            throw error;
        }
    }

    function setSettingsMessage(message, isError) {
        settingsMessage.textContent = message;
        settingsMessage.classList.toggle('is-error', Boolean(isError));
    }

    async function apiRequest(url, options) {
        const token = sessionStorage.getItem('mdweb-admin-token');
        if (!token)
            throw new Error('需要管理员令牌才能修改文档。');
        const response = await fetch(url, {
            ...options,
            headers: {
                'Content-Type': 'application/json',
                'X-Admin-Token': token,
                ...(options && options.headers),
            },
        });
        if (response.status === 401) {
            sessionStorage.removeItem('mdweb-admin-token');
            setAdminVerified(false);
            throw new Error('管理员令牌无效，请重试。');
        }
        const result = response.status === 204 ? null : await response.json();
        if (!response.ok)
            throw new Error(result && result.error ? result.error : '请求失败（' + response.status + '）。');
        return result;
    }

    async function apiUpload(url, body) {
        const token = sessionStorage.getItem('mdweb-admin-token');
        if (!token)
            throw new Error('需要先完成管理员验证。');
        const response = await fetch(url, {
            method: 'POST',
            headers: {'X-Admin-Token': token},
            body,
        });
        if (response.status === 401) {
            sessionStorage.removeItem('mdweb-admin-token');
            setAdminVerified(false);
        }
        const result = await response.json();
        if (!response.ok)
            throw new Error(result && result.error ? result.error : '导入失败（' + response.status + '）。');
        return result;
    }

    function openEditor(mode, path, content) {
        editingPath = mode === 'edit' ? path : null;
        title.textContent = mode === 'edit' ? '编辑文档' : '新建文档';
        pathInput.value = path;
        contentInput.value = content;
        errorEl.textContent = '';
        saveButton.disabled = false;
        dialog.showModal();
        pathInput.focus();
    }

    function defaultNewPath() {
        const parent = activePath.includes('/') ? activePath.slice(0, activePath.lastIndexOf('/') + 1) : '';
        return parent + 'new-document.md';
    }

    async function editCurrent() {
        await editDocument(activePath);
    }

    async function editDocument(path) {
        errorEl.textContent = '';
        try {
            const response = await fetch('/api/documents/' + encodePath(path), {cache: 'no-cache'});
            if (!response.ok)
                throw new Error('无法读取文档。');
            openEditor('edit', path, await response.text());
        } catch (error) {
            window.alert(error.message);
        }
    }

    async function deleteDocument(path) {
        if (!adminVerified) {
            requestAdmin(() => window.deleteDocument(path));
            return;
        }
        if (path === 'index.md' || !window.confirm('确定删除“' + path + '”吗？此操作无法撤销。'))
            return;
        await apiRequest('/api/documents/' + encodePath(path), {method: 'DELETE'});
        if (window.reloadDirectory)
            await window.reloadDirectory();
        if (currentPath() === path)
            location.hash = '#index.md';
    }

    document.addEventListener('markdown-page-loaded', (event) => {
        activePath = event.detail.path;
        document.getElementById('edit-document').disabled = false;
        document.getElementById('delete-document').disabled = activePath === 'index.md';
    });

    window.openDocumentEditor = (mode, path) => {
        if (!adminVerified) {
            requestAdmin(() => window.openDocumentEditor(mode, path));
            return;
        }
        if (mode === 'edit')
            return editDocument(path || activePath);
        openEditor('create', path || defaultNewPath(), '# 新建文档\n\n');
    };
    window.openFolderEditor = (mode, path) => {
        if (!adminVerified) {
            requestAdmin(() => window.openFolderEditor(mode, path));
            return;
        }
        editingFolderPath = mode === 'rename' ? path : null;
        folderTitle.textContent = mode === 'rename' ? '重命名文件夹' : '新建文件夹';
        folderPathInput.value = path;
        folderErrorEl.textContent = '';
        folderSaveButton.disabled = false;
        folderDialog.showModal();
        folderPathInput.focus();
    };
    window.deleteDocument = (path) => deleteDocument(path).catch((error) => window.alert(error.message));
    window.deleteFolder = async (path) => {
        if (!adminVerified) {
            requestAdmin(() => window.deleteFolder(path));
            return;
        }
        const message = '确定删除文件夹“' + path + '”及其中所有子文件夹和文档吗？此操作无法撤销。';
        if (!window.confirm(message))
            return;
        await apiRequest('/api/folders/' + encodePath(path), {method: 'DELETE'});
        if (window.reloadDirectory)
            await window.reloadDirectory();
        if (isWithinFolder(currentPath(), path))
            location.hash = '#index.md';
    };

    document.getElementById('new-document').addEventListener('click', () =>
        requestAdmin(() => {
            setSettingsMessage('', false);
            settingsDialog.showModal();
        }));
    document.getElementById('edit-document').addEventListener('click', editCurrent);
    document.getElementById('delete-document').addEventListener('click', () =>
        window.deleteDocument(activePath));

    document.getElementById('admin-verify').addEventListener('click', () => requestAdmin(null));
    adminForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        adminErrorEl.textContent = '';
        adminSubmitButton.disabled = true;
        try {
            const token = adminTokenInput.value.trim();
            await verifyToken(token);
            sessionStorage.setItem('mdweb-admin-token', token);
            setAdminVerified(true);
            adminDialog.close();
            adminTokenInput.value = '';
            const action = pendingAdminAction;
            pendingAdminAction = null;
            runAdminAction(action);
        } catch (error) {
            adminErrorEl.textContent = error.message;
            adminSubmitButton.disabled = false;
        }
    });

    function closeAdminDialog() {
        pendingAdminAction = null;
        adminDialog.close();
    }

    document.getElementById('admin-cancel').addEventListener('click', closeAdminDialog);
    document.getElementById('admin-close').addEventListener('click', closeAdminDialog);
    adminDialog.addEventListener('click', (event) => {
        if (event.target === adminDialog)
            closeAdminDialog();
    });

    function openNewDocument() {
        settingsDialog.close();
        window.openDocumentEditor('create', defaultNewPath());
    }

    function openCurrentEditor() {
        settingsDialog.close();
        editCurrent();
    }

    document.getElementById('settings-close').addEventListener('click', () => settingsDialog.close());
    document.getElementById('settings-new-document').addEventListener('click', openNewDocument);
    document.getElementById('settings-edit-document').addEventListener('click', openCurrentEditor);
    document.getElementById('settings-import-files').addEventListener('click', () =>
        document.getElementById('import-files').click());
    document.getElementById('settings-import-folder').addEventListener('click', () =>
        document.getElementById('import-folder').click());
    document.getElementById('settings-replace-file').addEventListener('click', () =>
        document.getElementById('replace-file').click());

    async function importDocuments(selectedFiles) {
        const files = selectedFiles.filter((file) => /\.md$/i.test(file.webkitRelativePath || file.name));
        if (!files.length) {
            setSettingsMessage('所选内容中没有 Markdown（.md）文件。', true);
            return;
        }
        const body = new FormData();
        for (const file of files) {
            const path = file.webkitRelativePath || file.name;
            const encodedPath = path.split('/').map(encodeURIComponent).join('/');
            body.append('files', file, encodedPath);
        }
        body.append('replace_existing', String(overwriteInput.checked));
        try {
            const result = await apiUpload('/api/documents/import', body);
            if (window.reloadDirectory)
                await window.reloadDirectory();
            if (result.replaced.includes(currentPath()))
                document.dispatchEvent(new CustomEvent('markdown-document-saved'));
            setSettingsMessage(
                '已导入 ' + result.imported.length + ' 篇，替换 ' + result.replaced.length + ' 篇。',
                false,
            );
        } catch (error) {
            setSettingsMessage(error.message, true);
        }
    }

    for (const inputId of ['import-files', 'import-folder']) {
        const input = document.getElementById(inputId);
        input.addEventListener('change', () => {
            const files = Array.from(input.files || []);
            input.value = '';
            if (files.length)
                importDocuments(files);
        });
    }

    const replaceInput = document.getElementById('replace-file');
    replaceInput.addEventListener('change', async () => {
        const file = replaceInput.files && replaceInput.files[0];
        replaceInput.value = '';
        if (!file)
            return;
        if (!window.confirm('确定用“' + file.name + '”替换当前文档“' + activePath + '”吗？'))
            return;
        try {
            await apiRequest('/api/documents/' + encodePath(activePath), {
                method: 'PUT',
                body: JSON.stringify({
                    path: activePath,
                    content: (await file.text()).replace(/^\uFEFF/, ''),
                }),
            });
            document.dispatchEvent(new CustomEvent('markdown-document-saved'));
            setSettingsMessage('当前文档已替换。', false);
        } catch (error) {
            setSettingsMessage(error.message, true);
        }
    });

    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        errorEl.textContent = '';
        saveButton.disabled = true;
        try {
            const path = pathInput.value.trim();
            const url = editingPath ? '/api/documents/' + encodePath(editingPath) : '/api/documents';
            const result = await apiRequest(url, {
                method: editingPath ? 'PUT' : 'POST',
                body: JSON.stringify({path, content: contentInput.value}),
            });
            dialog.close();
            if (window.reloadDirectory)
                await window.reloadDirectory();
            if (editingPath === result.path) {
                document.dispatchEvent(new CustomEvent('markdown-document-saved'));
            } else {
                location.hash = '#' + encodePath(result.path);
            }
        } catch (error) {
            errorEl.textContent = error.message;
            saveButton.disabled = false;
        }
    });

    folderForm.addEventListener('submit', async (event) => {
        event.preventDefault();
        folderErrorEl.textContent = '';
        folderSaveButton.disabled = true;
        try {
            const path = folderPathInput.value.trim();
            const url = editingFolderPath
                ? '/api/folders/' + encodePath(editingFolderPath)
                : '/api/folders';
            const result = await apiRequest(url, {
                method: editingFolderPath ? 'PUT' : 'POST',
                body: JSON.stringify({path}),
            });
            folderDialog.close();
            if (window.reloadDirectory)
                await window.reloadDirectory();
            if (editingFolderPath) {
                const pagePath = currentPath();
                if (isWithinFolder(pagePath, editingFolderPath)) {
                    location.hash = '#' + encodePath(result.path + pagePath.slice(editingFolderPath.length));
                } else {
                    document.dispatchEvent(new CustomEvent('markdown-document-saved'));
                }
            }
        } catch (error) {
            folderErrorEl.textContent = error.message;
            folderSaveButton.disabled = false;
        }
    });

    document.getElementById('editor-cancel').addEventListener('click', () => dialog.close());
    document.getElementById('editor-close').addEventListener('click', () => dialog.close());
    dialog.addEventListener('click', (event) => {
        if (event.target === dialog)
            dialog.close();
    });
    document.getElementById('folder-cancel').addEventListener('click', () => folderDialog.close());
    document.getElementById('folder-editor-close').addEventListener('click', () => folderDialog.close());
    folderDialog.addEventListener('click', (event) => {
        if (event.target === folderDialog)
            folderDialog.close();
    });

    function isWithinFolder(path, folderPath) {
        return path === folderPath || path.startsWith(folderPath + '/');
    }

    settingsDialog.addEventListener('click', (event) => {
        if (event.target === settingsDialog)
            settingsDialog.close();
    });

    setAdminVerified(false);
    const savedToken = sessionStorage.getItem('mdweb-admin-token');
    if (savedToken) {
        verifyToken(savedToken)
            .then(() => setAdminVerified(true))
            .catch((error) => {
                if (error.status === 401)
                    sessionStorage.removeItem('mdweb-admin-token');
                console.error('Could not restore administrator verification.', error);
            });
    }
})();
