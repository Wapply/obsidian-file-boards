import {
	App,
	ButtonComponent,
	ItemView,
	Menu,
	Modal,
	Notice,
	Platform,
	Plugin,
	TAbstractFile,
	TFile,
	TFolder,
	TextComponent,
	WorkspaceLeaf,
	getAllTags,
	normalizePath,
	setIcon,
} from 'obsidian';
import {
	BooleanFilterKey,
	DEFAULT_SETTINGS,
	FileBoardsSettingTab,
	FileBoardsSettings,
} from './settings';

export const VIEW_TYPE_FILE_BOARDS = 'card-board-view';

const IMAGE_LINK_REGEX = /!\[\[(.*?)\]\]|!\[(.*?)\]\(([^)]*)\)/g;
const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'gif', 'bmp', 'webp', 'svg'];
const VIDEO_EXTS = ['mp4', 'webm', 'mkv'];
const AUDIO_EXTS = ['mp3', 'wav', 'm4a', 'flac', 'ogg'];

function escapeRegExp(value: string): string {
	return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeEmbedPath(rawPath: string): string {
	const cleaned = rawPath.split('|')[0].trim();
	if (cleaned.startsWith('file:///')) {
		return decodeURI(cleaned)
			.replace(/^file:\/{2,3}/, '')
			.replace(/\\/g, '/');
	}
	return cleaned;
}

function getFilePriority(item: TAbstractFile): number {
	if (item instanceof TFolder) return 0;
	if (!(item instanceof TFile)) return 6;
	const ext = item.extension.toLowerCase();
	if (ext === 'md') return 1;
	if (IMAGE_EXTS.includes(ext)) return 2;
	if (VIDEO_EXTS.includes(ext)) return 3;
	if (AUDIO_EXTS.includes(ext)) return 4;
	if (['exe', 'msi', 'dmg', 'app'].includes(ext)) return 5;
	return 6;
}

export default class FileBoardsPlugin extends Plugin {
	settings: FileBoardsSettings;
	view: FileBoardsView | null = null;

	async onload(): Promise<void> {
		await this.loadSettings();
		this.addSettingTab(new FileBoardsSettingTab(this.app, this));

		this.registerView(VIEW_TYPE_FILE_BOARDS, (leaf) => {
			this.view = new FileBoardsView(leaf, this);
			return this.view;
		});

		this.addRibbonIcon('layout-grid', 'Open board', () => {
			void this.activateView();
		});

		this.addCommand({
			id: 'open-board',
			name: 'Open board',
			callback: () => {
				void this.activateView();
			},
		});

		this.addCommand({
			id: 'navigate-back',
			name: 'Go back',
			callback: () => {
				this.view?.goBack();
			},
		});

		this.addCommand({
			id: 'navigate-forward',
			name: 'Go forward',
			callback: () => {
				this.view?.goForward();
			},
		});

		this.addCommand({
			id: 'navigate-home',
			name: 'Go to root',
			callback: () => {
				this.view?.goHome();
			},
		});

		this.registerEvent(
			this.app.vault.on('rename', (file, oldPath) => {
				this.handleRename(file, oldPath);
			})
		);
		this.registerEvent(
			this.app.vault.on('create', () => this.refreshOpenViews())
		);
		this.registerEvent(
			this.app.vault.on('delete', () => this.refreshOpenViews())
		);
	}

	private handleRename(file: TAbstractFile, oldPath: string): void {
		const oldName = oldPath.split('/').pop();
		const newName = file.name;
		const parentPath = file.parent?.path ?? '';
		let changed = false;

		if (oldName && this.settings.customOrders[parentPath]) {
			const order = this.settings.customOrders[parentPath];
			const index = order.indexOf(oldName);
			if (index !== -1) {
				order[index] = newName;
				changed = true;
			}
		}

		const pinnedIdx = this.settings.pinnedFiles.indexOf(oldPath);
		if (pinnedIdx !== -1) {
			this.settings.pinnedFiles[pinnedIdx] = file.path;
			changed = true;
		}

		if (this.settings.folderThumbnails[oldPath] !== undefined) {
			this.settings.folderThumbnails[file.path] =
				this.settings.folderThumbnails[oldPath];
			delete this.settings.folderThumbnails[oldPath];
			changed = true;
		}

		if (this.settings.noteThumbnails[oldPath] !== undefined) {
			this.settings.noteThumbnails[file.path] =
				this.settings.noteThumbnails[oldPath];
			delete this.settings.noteThumbnails[oldPath];
			changed = true;
		}

		if (changed) {
			void this.saveSettings();
		} else {
			this.refreshOpenViews();
		}
	}

	async activateView(): Promise<void> {
		const { workspace } = this.app;
		const existing = workspace.getLeavesOfType(VIEW_TYPE_FILE_BOARDS);
		const leaf: WorkspaceLeaf = existing[0] ?? workspace.getLeaf('tab');

		if (existing.length === 0) {
			await leaf.setViewState({ type: VIEW_TYPE_FILE_BOARDS, active: true });
		}
		await workspace.revealLeaf(leaf);
	}

	refreshOpenViews(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_FILE_BOARDS)) {
			if (leaf.view instanceof FileBoardsView) {
				void leaf.view.renderView();
			}
		}
	}

	async loadSettings(): Promise<void> {
		const data = (await this.loadData()) as Partial<FileBoardsSettings> | null;
		this.settings = Object.assign({}, DEFAULT_SETTINGS, data);
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
		this.refreshOpenViews();
	}
}

class PromptModal extends Modal {
	private modalTitle: string;
	private placeholder: string;
	private onSubmit: (value: string) => void | Promise<void>;

	constructor(
		app: App,
		title: string,
		placeholder: string,
		onSubmit: (value: string) => void | Promise<void>
	) {
		super(app);
		this.modalTitle = title;
		this.placeholder = placeholder;
		this.onSubmit = onSubmit;
	}

	onOpen(): void {
		this.setTitle(this.modalTitle);
		const { contentEl } = this;

		const textComponent = new TextComponent(contentEl);
		textComponent.setPlaceholder(this.placeholder);
		textComponent.inputEl.addClass('fb-prompt-input');

		const buttonContainer = contentEl.createDiv({ cls: 'modal-button-container' });
		new ButtonComponent(buttonContainer)
			.setButtonText('Cancel')
			.onClick(() => this.close());

		const submit = (): void => {
			void this.onSubmit(textComponent.getValue().trim());
			this.close();
		};

		new ButtonComponent(buttonContainer)
			.setButtonText('Save')
			.setCta()
			.onClick(submit);

		textComponent.inputEl.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') submit();
		});
		textComponent.inputEl.focus();
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

class FileBoardsView extends ItemView {
	plugin: FileBoardsPlugin;
	private folderStack: TFolder[];
	private forwardStack: TFolder[] = [];
	private draggedElement: HTMLElement | null = null;
	private draggedFile: TAbstractFile | null = null;
	private searchQuery = '';
	private menuCleanup: (() => void) | null = null;
	private searchTimer: number | null = null;

	constructor(leaf: WorkspaceLeaf, plugin: FileBoardsPlugin) {
		super(leaf);
		this.plugin = plugin;
		this.folderStack = [this.app.vault.getRoot()];
	}

	getViewType(): string {
		return VIEW_TYPE_FILE_BOARDS;
	}

	getDisplayText(): string {
		return 'File Boards';
	}

	getIcon(): string {
		return 'layout-grid';
	}

	goBack(): void {
		if (this.folderStack.length <= 1) return;
		const current = this.folderStack.pop();
		if (current) this.forwardStack.push(current);
		void this.renderView();
	}

	goForward(): void {
		const next = this.forwardStack.pop();
		if (!next) return;
		this.folderStack.push(next);
		void this.renderView();
	}

	goHome(): void {
		this.folderStack = [this.app.vault.getRoot()];
		this.forwardStack = [];
		void this.renderView();
	}

	async onOpen(): Promise<void> {
		this.contentEl.addEventListener('mouseup', (e) => {
			if (e.button === 3) {
				e.preventDefault();
				this.goBack();
			} else if (e.button === 4) {
				e.preventDefault();
				this.goForward();
			}
		});
		await this.renderView();
	}

	async onClose(): Promise<void> {
		if (this.menuCleanup) {
			this.menuCleanup();
			this.menuCleanup = null;
		}
		if (this.searchTimer !== null) {
			window.clearTimeout(this.searchTimer);
			this.searchTimer = null;
		}
	}

	async renderView(): Promise<void> {
		const container = this.contentEl;
		container.empty();
		container.addClass('board-container');

		while (
			this.folderStack.length > 1 &&
			!this.app.vault.getAbstractFileByPath(
				this.folderStack[this.folderStack.length - 1].path
			)
		) {
			this.folderStack.pop();
		}

		await this.createFolderView(
			this.folderStack[this.folderStack.length - 1],
			container
		);
	}

	private async createFolderView(
		folder: TFolder,
		parent: HTMLElement
	): Promise<void> {
		const folderContainer = parent.createDiv({ cls: 'folder-container' });
		const folderHeader = folderContainer.createDiv({ cls: 'folder-header' });

		if (this.folderStack.length > 1) {
			const backButton = folderHeader.createEl('button', {
				cls: 'back-button',
				attr: { 'aria-label': 'Go back' },
			});
			setIcon(backButton, 'arrow-left');
			backButton.addEventListener('click', () => this.goBack());
		}

		const homeButton = folderHeader.createEl('button', {
			cls: 'back-button',
			attr: { 'aria-label': 'Go to root' },
		});
		setIcon(homeButton, 'home');
		homeButton.addEventListener('click', () => this.goHome());

		if (this.forwardStack.length > 0) {
			const forwardButton = folderHeader.createEl('button', {
				cls: 'back-button',
				attr: { 'aria-label': 'Go forward' },
			});
			setIcon(forwardButton, 'arrow-right');
			forwardButton.addEventListener('click', () => this.goForward());
		}

		folderHeader.createDiv({
			cls: 'folder-header-title',
			text: folder.isRoot() ? this.app.vault.getName() : folder.name,
		});

		const searchInput = folderHeader.createEl('input', {
			cls: 'board-search-input',
			attr: { type: 'search', placeholder: 'Filter notes...' },
		});
		searchInput.value = this.searchQuery;
		searchInput.addEventListener('input', () => {
			if (this.searchTimer !== null) window.clearTimeout(this.searchTimer);
			this.searchTimer = window.setTimeout(() => {
				this.searchQuery = searchInput.value.toLowerCase();
				void this.renderView().then(() => {
					const newInput = this.contentEl.querySelector<HTMLInputElement>(
						'.board-search-input'
					);
					if (newInput) {
						newInput.value = this.searchQuery;
						newInput.focus();
						newInput.setSelectionRange(
							this.searchQuery.length,
							this.searchQuery.length
						);
					}
				});
			}, 300);
		});

		const actions = folderHeader.createDiv({ cls: 'header-actions' });

		const addNoteBtn = actions.createEl('button', {
			cls: 'action-button',
			attr: { 'aria-label': 'New note', title: 'New note' },
		});
		setIcon(addNoteBtn, 'file-plus');
		addNoteBtn.addEventListener('click', () => this.promptNewNote(folder));

		const addFolderBtn = actions.createEl('button', {
			cls: 'action-button',
			attr: { 'aria-label': 'New folder', title: 'New folder' },
		});
		setIcon(addFolderBtn, 'folder-plus');
		addFolderBtn.addEventListener('click', () => this.promptNewFolder(folder));

		actions.createDiv({ cls: 'header-divider' });

		const isCustom = this.plugin.settings.isCustomOrder;
		const modeButton = actions.createEl('button', { cls: 'action-button' });
		setIcon(modeButton, isCustom ? 'list-ordered' : 'zap');
		modeButton.createSpan({ text: isCustom ? ' Custom' : ' Auto' });
		modeButton.addEventListener('click', async () => {
			this.plugin.settings.isCustomOrder = !this.plugin.settings.isCustomOrder;
			await this.plugin.saveSettings();
		});

		if (isCustom) {
			const sortOnceBtn = actions.createEl('button', {
				cls: 'action-button',
				attr: { title: 'Sort alphabetically once' },
			});
			setIcon(sortOnceBtn, 'sort-asc');
			sortOnceBtn.createSpan({ text: ' A-Z' });
			sortOnceBtn.addEventListener('click', async () => {
				const currentItems = [...folder.children];
				currentItems.sort((a, b) => {
					const prioDiff = getFilePriority(a) - getFilePriority(b);
					return prioDiff !== 0 ? prioDiff : a.name.localeCompare(b.name);
				});
				const pinned = this.plugin.settings.pinnedFiles;
				const sortedPinned = currentItems
					.filter((i) => pinned.includes(i.path))
					.sort((a, b) => pinned.indexOf(a.path) - pinned.indexOf(b.path));
				const sortedUnpinned = currentItems.filter(
					(i) => !pinned.includes(i.path)
				);
				this.plugin.settings.customOrders[folder.path] = [
					...sortedPinned,
					...sortedUnpinned,
				].map((i) => i.name);
				await this.plugin.saveSettings();
			});
		}

		const filesToggle = actions.createEl('button', {
			cls: `action-button ${this.plugin.settings.showFiles ? 'active' : ''}`,
			attr: { title: 'Toggle file visibility' },
		});
		setIcon(filesToggle, this.plugin.settings.showFiles ? 'eye' : 'eye-off');
		filesToggle.createSpan({ text: ' Files' });
		filesToggle.addEventListener('click', async () => {
			this.plugin.settings.showFiles = !this.plugin.settings.showFiles;
			await this.plugin.saveSettings();
		});

		this.buildFilterMenu(actions, isCustom);

		const notesContainer = folderContainer.createDiv({ cls: 'notes-container' });
		const items = this.sortFolderItems(folder);
		const columnCount = this.plugin.settings.columns || 3;
		const columns: HTMLElement[] = [];
		for (let i = 0; i < columnCount; i++) {
			columns.push(notesContainer.createDiv({ cls: 'board-column' }));
		}

		let renderedIndex = 0;
		for (const item of items) {
			if (this.searchQuery && !(await this.matchesSearch(item))) continue;

			let card: HTMLElement | null = null;
			if (item instanceof TFolder) {
				card = this.createFolderCard(item);
			} else if (item instanceof TFile) {
				if (item.extension === 'md') {
					card = await this.createNoteCard(item);
				} else if (this.shouldShowMediaFile(item)) {
					card = this.createMediaFileCard(item);
				}
			}

			if (card) {
				columns[renderedIndex % columnCount].appendChild(card);
				renderedIndex += 1;
			}
		}

		if (renderedIndex === 0) {
			const emptyState = notesContainer.createDiv({ cls: 'board-empty-state' });
			const emptyIcon = emptyState.createDiv();
			setIcon(emptyIcon, 'file-text');
			emptyState.createEl('h3', {
				text: this.searchQuery
					? 'No matching notes found'
					: 'This folder is empty',
			});
			emptyState.createEl('p', {
				text: this.searchQuery
					? 'Try a different search term'
					: 'Create a new note to get started',
			});
			if (!this.searchQuery) {
				const createBtn = emptyState.createEl('button', {
					cls: 'action-button',
					text: 'New note',
				});
				createBtn.addEventListener('click', () => this.promptNewNote(folder));
			}
		}

		this.enableDragAndDrop(notesContainer, folder.path, items);
	}

	private buildFilterMenu(actions: HTMLElement, isCustom: boolean): void {
		const filterContainer = actions.createDiv({ cls: 'filter-container' });
		const filterButton = filterContainer.createEl('button', {
			cls: 'action-button',
			attr: { 'aria-label': 'Display options' },
		});
		setIcon(filterButton, 'settings-2');
		const filterMenu = filterContainer.createDiv({ cls: 'filter-menu' });

		const addFilterItem = (
			label: string,
			icon: string,
			key: BooleanFilterKey
		): void => {
			const item = filterMenu.createDiv({ cls: 'filter-item' });
			const checkbox = item.createEl('input', { attr: { type: 'checkbox' } });
			checkbox.checked = this.plugin.settings[key];
			const labelSpan = item.createSpan({ cls: 'filter-label' });
			setIcon(labelSpan, icon);
			labelSpan.createSpan({ text: ` ${label}` });

			const toggle = async (val: boolean): Promise<void> => {
				this.plugin.settings[key] = val;
				checkbox.checked = val;
				await this.plugin.saveSettings();
			};

			item.addEventListener('click', (e) => {
				e.stopPropagation();
				void toggle(!checkbox.checked);
			});
			checkbox.addEventListener('click', (e) => {
				e.stopPropagation();
				void toggle(checkbox.checked);
			});
		};

		if (!isCustom) {
			filterMenu.createDiv({
				cls: 'filter-section-title',
				text: 'Auto sorting',
			});
			addFilterItem('Alphabetical', 'sort-asc', 'autoSortAlphabetical');
			addFilterItem('Group by type', 'folder-tree', 'autoSortByType');
			filterMenu.createEl('hr');
		}

		filterMenu.createDiv({
			cls: 'filter-section-title',
			text: 'Media display',
		});
		addFilterItem('Images', 'image', 'showImages');
		addFilterItem('Videos', 'video', 'showVideos');
		addFilterItem('Audio', 'music', 'showAudios');

		if (this.menuCleanup) {
			this.menuCleanup();
			this.menuCleanup = null;
		}

		filterButton.addEventListener('click', (e) => {
			e.stopPropagation();
			const isShown = filterMenu.classList.toggle('show');
			if (this.menuCleanup) {
				this.menuCleanup();
				this.menuCleanup = null;
			}
			if (isShown) {
				const handler = (ev: MouseEvent): void => {
					if (!filterContainer.contains(ev.target as Node)) {
						filterMenu.classList.remove('show');
						document.removeEventListener('click', handler);
						this.menuCleanup = null;
					}
				};
				window.setTimeout(() => document.addEventListener('click', handler), 0);
				this.menuCleanup = () => document.removeEventListener('click', handler);
			}
		});
	}

	private sortFolderItems(folder: TFolder): TAbstractFile[] {
		const pinned = this.plugin.settings.pinnedFiles;
		const pinnedItems = folder.children
			.filter((i) => pinned.includes(i.path))
			.sort((a, b) => pinned.indexOf(a.path) - pinned.indexOf(b.path));
		const unpinnedItems = folder.children.filter(
			(i) => !pinned.includes(i.path)
		);

		if (this.plugin.settings.isCustomOrder) {
			const order = this.plugin.settings.customOrders[folder.path] ?? [];
			unpinnedItems.sort((a, b) => {
				const idxA = order.indexOf(a.name);
				const idxB = order.indexOf(b.name);
				if (idxA === -1 && idxB === -1) return a.name.localeCompare(b.name);
				if (idxA === -1) return 1;
				if (idxB === -1) return -1;
				return idxA - idxB;
			});
		} else {
			unpinnedItems.sort((a, b) => {
				if (this.plugin.settings.autoSortByType) {
					const prioDiff = getFilePriority(a) - getFilePriority(b);
					if (prioDiff !== 0) return prioDiff;
				}
				return this.plugin.settings.autoSortAlphabetical
					? a.name.localeCompare(b.name)
					: 0;
			});
		}

		return [...pinnedItems, ...unpinnedItems];
	}

	private async matchesSearch(item: TAbstractFile): Promise<boolean> {
		if (item.name.toLowerCase().includes(this.searchQuery)) return true;
		if (item instanceof TFile && item.extension === 'md') {
			try {
				const content = await this.app.vault.cachedRead(item);
				return content.toLowerCase().includes(this.searchQuery);
			} catch {
				return false;
			}
		}
		return false;
	}

	private shouldShowMediaFile(file: TFile): boolean {
		if (!this.plugin.settings.showFiles) return false;
		const ext = file.extension.toLowerCase();
		const isImage = IMAGE_EXTS.includes(ext);
		const isVideo = VIDEO_EXTS.includes(ext);
		const isAudio = AUDIO_EXTS.includes(ext);
		return (
			(isImage && this.plugin.settings.showImages) ||
			(isVideo && this.plugin.settings.showVideos) ||
			(isAudio && this.plugin.settings.showAudios) ||
			(!isImage && !isVideo && !isAudio)
		);
	}

	private enableDragAndDrop(
		container: HTMLElement,
		folderPath: string,
		items: TAbstractFile[]
	): void {
		const cards = container.querySelectorAll<HTMLElement>('.card');
		cards.forEach((card) => {
			card.draggable = true;
			const fileName = card.getAttribute('data-filename');
			const file = items.find((i) => i.name === fileName) ?? null;

			card.addEventListener('dragstart', (e) => {
				this.draggedElement = card;
				this.draggedFile = file;
				card.addClass('dragging');
				if (e.dataTransfer) {
					e.dataTransfer.effectAllowed = 'move';
					e.dataTransfer.setData('text/plain', fileName ?? '');
				}
			});

			card.addEventListener('dragend', () => {
				card.removeClass('dragging');
				this.draggedElement = null;
				this.draggedFile = null;
				container.querySelectorAll('.card').forEach((c) => {
					c.removeClass('drag-over');
					c.removeClass('folder-drag-over');
				});
			});

			card.addEventListener('dragover', (e) => {
				e.preventDefault();
				if (card === this.draggedElement) return;
				if (card.hasClass('folder-card')) {
					card.addClass('folder-drag-over');
				} else if (this.plugin.settings.isCustomOrder) {
					card.addClass('drag-over');
				}
			});

			card.addEventListener('dragleave', () => {
				card.removeClass('drag-over');
				card.removeClass('folder-drag-over');
			});

			card.addEventListener('drop', async (e) => {
				e.preventDefault();
				if (
					card === this.draggedElement ||
					!this.draggedElement ||
					!this.draggedFile
				) {
					return;
				}

				if (card.hasClass('folder-card')) {
					const targetName = card.getAttribute('data-filename');
					const targetFolder = items.find(
						(i): i is TFolder => i instanceof TFolder && i.name === targetName
					);
					if (
						targetFolder &&
						targetFolder.path !== this.draggedFile.parent?.path
					) {
						if (
							this.draggedFile instanceof TFolder &&
							targetFolder.path.startsWith(this.draggedFile.path)
						) {
							return;
						}
						const newPath = normalizePath(
							`${targetFolder.path}/${this.draggedFile.name}`
						);
						try {
							await this.app.fileManager.renameFile(this.draggedFile, newPath);
						} catch (err) {
							new Notice(`Failed to move file: ${String(err)}`);
						}
						await this.renderView();
						return;
					}
				}

				if (this.plugin.settings.isCustomOrder) {
					const targetName = card.getAttribute('data-filename');
					const draggedName = this.draggedElement.getAttribute('data-filename');
					if (!targetName || !draggedName) return;

					const tempOrder = items
						.map((i) => i.name)
						.filter((n) => n !== draggedName);
					const finalToIndex = tempOrder.indexOf(targetName);
					const rect = card.getBoundingClientRect();
					const insertIndex =
						e.clientY > rect.top + rect.height / 2
							? finalToIndex + 1
							: finalToIndex;
					tempOrder.splice(insertIndex, 0, draggedName);
					this.plugin.settings.customOrders[folderPath] = tempOrder;
					await this.plugin.saveSettings();
				}
			});
		});
	}

	private setupContextMenu(card: HTMLElement, file: TAbstractFile): void {
		card.addEventListener('contextmenu', (e) => {
			e.preventDefault();
			const menu = new Menu();

			if (file instanceof TFolder) {
				menu.addItem((item) =>
					item
						.setTitle('Create note inside')
						.setIcon('file-plus')
						.onClick(() => this.promptNewNote(file))
				);
				menu.addSeparator();

				const hasThumb = Boolean(this.plugin.settings.folderThumbnails[file.path]);
				menu.addItem((item) =>
					item
						.setTitle(hasThumb ? 'Change thumbnail' : 'Set thumbnail')
						.setIcon('image')
						.onClick(() => {
							new PromptModal(
								this.app,
								'Folder thumbnail',
								'Image path (e.g. Attachments/cover.png)',
								async (path) => {
									if (!path) return;
									this.plugin.settings.folderThumbnails[file.path] = path;
									await this.plugin.saveSettings();
								}
							).open();
						})
				);
				if (hasThumb) {
					menu.addItem((item) =>
						item
							.setTitle('Remove thumbnail')
							.setIcon('trash')
							.onClick(async () => {
								delete this.plugin.settings.folderThumbnails[file.path];
								await this.plugin.saveSettings();
							})
					);
				}
				menu.addSeparator();
			}

			if (file instanceof TFile) {
				const isPinned = this.plugin.settings.pinnedFiles.includes(file.path);
				menu.addItem((item) =>
					item
						.setTitle(isPinned ? 'Unpin' : 'Pin to top')
						.setIcon(isPinned ? 'pin-off' : 'pin')
						.onClick(async () => {
							if (isPinned) {
								this.plugin.settings.pinnedFiles =
									this.plugin.settings.pinnedFiles.filter((p) => p !== file.path);
							} else {
								this.plugin.settings.pinnedFiles.push(file.path);
							}
							await this.plugin.saveSettings();
						})
				);
				menu.addSeparator();

				if (file.extension === 'md') {
					const hasThumb = Boolean(this.plugin.settings.noteThumbnails[file.path]);
					menu.addItem((item) =>
						item
							.setTitle(hasThumb ? 'Change thumbnail' : 'Set thumbnail')
							.setIcon('image')
							.onClick(() => {
								new PromptModal(
									this.app,
									'Note thumbnail',
									'Image path (e.g. Attachments/img.png)',
									async (path) => {
										if (!path) return;
										this.plugin.settings.noteThumbnails[file.path] = path;
										await this.plugin.saveSettings();
									}
								).open();
							})
					);
					if (hasThumb) {
						menu.addItem((item) =>
							item
								.setTitle('Remove thumbnail')
								.setIcon('trash')
								.onClick(async () => {
									delete this.plugin.settings.noteThumbnails[file.path];
									await this.plugin.saveSettings();
								})
						);
					}
					menu.addSeparator();
				}
			}

			menu.addItem((item) =>
				item
					.setTitle('Rename')
					.setIcon('edit-3')
					.onClick(() => {
						new PromptModal(this.app, 'Rename', file.name, async (newName) => {
							if (!newName || newName === file.name) return;
							const parent = file.parent ? file.parent.path : '';
							const newPath = normalizePath(
								parent ? `${parent}/${newName}` : newName
							);
							try {
								await this.app.fileManager.renameFile(file, newPath);
							} catch (err) {
								new Notice(`Failed to rename: ${String(err)}`);
							}
						}).open();
					})
			);

			menu.addItem((item) =>
				item
					.setTitle('Delete')
					.setIcon('trash')
					.onClick(async () => {
						try {
							await this.app.fileManager.trashFile(file);
						} catch (err) {
							new Notice(`Failed to delete: ${String(err)}`);
						}
					})
			);

			if (Platform.isDesktop) {
				menu.addItem((item) =>
					item
						.setTitle('Show in system explorer')
						.setIcon('folder-open')
						.onClick(() => {
							const appWithExplorer = this.app as App & {
								showInFolder?: (path: string) => void;
							};
							appWithExplorer.showInFolder?.(file.path);
						})
				);
			}

			menu.showAtMouseEvent(e);
		});
	}

	private promptNewNote(folder: TFolder): void {
		new PromptModal(this.app, 'New note', 'Note name...', async (name) => {
			if (!name) return;
			const fileName = name.endsWith('.md') ? name : `${name}.md`;
			const path = normalizePath(
				folder.isRoot() ? fileName : `${folder.path}/${fileName}`
			);
			try {
				await this.app.vault.create(path, '');
			} catch (err) {
				new Notice(`Failed to create note: ${String(err)}`);
			}
		}).open();
	}

	private promptNewFolder(folder: TFolder): void {
		new PromptModal(this.app, 'New folder', 'Folder name...', async (name) => {
			if (!name) return;
			const path = normalizePath(
				folder.isRoot() ? name : `${folder.path}/${name}`
			);
			try {
				await this.app.vault.createFolder(path);
			} catch (err) {
				new Notice(`Failed to create folder: ${String(err)}`);
			}
		}).open();
	}

	private createFolderCard(folder: TFolder): HTMLElement {
		const card = createDiv({ cls: ['card', 'folder-card'] });
		card.setAttribute('data-filename', folder.name);
		this.setupContextMenu(card, folder);

		const thumbPath = this.plugin.settings.folderThumbnails[folder.path];
		if (thumbPath) {
			const fileLink = this.app.metadataCache.getFirstLinkpathDest(
				thumbPath,
				folder.path
			);
			if (fileLink) {
				const thumbContainer = card.createDiv({
					cls: 'card-thumbnail-container folder-thumbnail',
				});
				const img = thumbContainer.createEl('img');
				img.src = this.app.vault.adapter.getResourcePath(fileLink.path);
				img.alt = folder.name;
			}
		}

		const titleContainer = card.createDiv({ cls: 'folder-title' });
		const iconEl = titleContainer.createSpan({ cls: 'folder-card-icon' });
		setIcon(iconEl, 'folder');
		titleContainer.createSpan({ text: folder.name });

		card.addEventListener('click', () => {
			this.folderStack.push(folder);
			this.forwardStack = [];
			void this.renderView();
		});
		return card;
	}

	private async createNoteCard(file: TFile): Promise<HTMLElement> {
		const modeClass = `mode-${this.plugin.settings.thumbnailMode}`;
		const card = createDiv({ cls: `card ${modeClass}` });
		card.setAttribute('data-filename', file.name);
		this.setupContextMenu(card, file);

		if (this.plugin.settings.pinnedFiles.includes(file.path)) {
			const pinBadge = card.createDiv({ cls: 'pin-badge' });
			setIcon(pinBadge, 'pin');
		}

		const configButton = card.createEl('button', {
			cls: 'config-button',
			attr: { 'aria-label': 'Note config', title: 'Note config' },
		});
		setIcon(configButton, 'more-vertical');
		configButton.addEventListener('click', (e) => {
			e.stopPropagation();
			new NoteConfigModal(this.app, file, this).open();
		});

		const content = await this.app.vault.cachedRead(file);
		const thumb = this.getThumbnailFromFileContent(file, content);
		if (thumb) {
			const thumbContainer = card.createDiv({ cls: 'card-thumbnail-container' });
			thumbContainer.appendChild(thumb);
		}

		const contentArea = card.createDiv({ cls: 'card-content' });
		contentArea.createDiv({ cls: 'card-title', text: file.basename });

		const snippet = this.getSnippetFromContent(content);
		if (snippet) {
			contentArea.createDiv({ cls: 'card-snippet', text: snippet });
		}

		if (this.plugin.settings.showDates) {
			const datesEl = contentArea.createDiv({ cls: 'card-dates' });
			datesEl.createSpan({
				cls: 'card-date',
				text: `Created: ${new Date(file.stat.ctime).toLocaleDateString()}`,
			});
			datesEl.createSpan({
				cls: 'card-date',
				text: `Modified: ${new Date(file.stat.mtime).toLocaleDateString()}`,
			});
		}

		const tags = this.getTags(file);
		if (tags.length > 0) {
			const tagsEl = contentArea.createDiv({ cls: 'card-tags' });
			tags.forEach((tag) => {
				tagsEl.createDiv({ cls: 'card-tag', text: tag });
			});
		}

		card.addEventListener('click', () => {
			if (this.draggedElement) return;
			void this.app.workspace.openLinkText(
				file.path,
				'',
				this.plugin.settings.openNoteInNewTab
			);
		});

		return card;
	}

	private createMediaFileCard(file: TFile): HTMLElement {
		const card = createDiv({ cls: 'card mode-cover media-file-card' });
		card.setAttribute('data-filename', file.name);
		this.setupContextMenu(card, file);

		if (this.plugin.settings.pinnedFiles.includes(file.path)) {
			const pinBadge = card.createDiv({ cls: 'pin-badge' });
			setIcon(pinBadge, 'pin');
		}

		const ext = file.extension.toLowerCase();
		const resourcePath = this.app.vault.adapter.getResourcePath(file.path);
		const thumbContainer = card.createDiv({ cls: 'card-thumbnail-container' });

		if (IMAGE_EXTS.includes(ext)) {
			const img = thumbContainer.createEl('img');
			img.src = resourcePath;
			img.alt = file.name;
		} else if (VIDEO_EXTS.includes(ext)) {
			const video = thumbContainer.createEl('video');
			video.src = resourcePath;
			video.muted = true;
			video.loop = true;
			video.autoplay = true;
		} else if (AUDIO_EXTS.includes(ext)) {
			const audioIcon = thumbContainer.createDiv({ cls: 'audio-thumbnail' });
			setIcon(audioIcon, 'music');
			audioIcon.createSpan({ text: ' Audio' });
		} else {
			const otherIcon = thumbContainer.createDiv({ cls: 'audio-thumbnail' });
			setIcon(otherIcon, 'file-text');
			otherIcon.createSpan({ text: ` ${ext.toUpperCase()}` });
		}

		const contentArea = card.createDiv({ cls: 'card-content' });
		contentArea.createDiv({ cls: 'card-title', text: file.name });

		if (this.plugin.settings.showDates) {
			const datesEl = contentArea.createDiv({ cls: 'card-dates' });
			datesEl.createSpan({
				cls: 'card-date',
				text: `Created: ${new Date(file.stat.ctime).toLocaleDateString()}`,
			});
			datesEl.createSpan({
				cls: 'card-date',
				text: `Modified: ${new Date(file.stat.mtime).toLocaleDateString()}`,
			});
		}

		card.addEventListener('click', () => {
			if (this.draggedElement) return;
			void this.app.workspace.getLeaf().openFile(file);
		});

		return card;
	}

	private getSnippetFromContent(content: string): string | null {
		const clean = content
			.replace(/^---[\s\S]*?---/, '')
			.replace(/!\[\[.*?\]\]/g, '')
			.replace(/!\[.*?\]\(.*?\)/g, '')
			.replace(/\[\[(.*?)\]\]/g, '$1')
			.replace(/#[^\s#]+/g, '')
			.replace(/[*_`#>-]/g, ' ')
			.replace(/\s+/g, ' ')
			.trim();
		if (!clean) return null;
		return clean.length > 140 ? `${clean.slice(0, 140)}…` : clean;
	}

	private getTags(file: TFile): string[] {
		const cache = this.app.metadataCache.getFileCache(file);
		return cache ? getAllTags(cache) ?? [] : [];
	}

	private getThumbnailFromFileContent(
		file: TFile,
		content: string
	): HTMLElement | null {
		const manualThumb = this.plugin.settings.noteThumbnails[file.path];
		if (manualThumb) {
			const fileLink = this.app.metadataCache.getFirstLinkpathDest(
				manualThumb,
				file.path
			);
			if (fileLink) {
				const img = createEl('img');
				img.src = this.app.vault.adapter.getResourcePath(fileLink.path);
				img.alt = file.basename;
				return img;
			}
		}

		const regex = new RegExp(IMAGE_LINK_REGEX.source, 'g');
		let match: RegExpExecArray | null;
		while ((match = regex.exec(content)) !== null) {
			const raw = match[1] || match[3];
			if (!raw) continue;
			const filePath = normalizeEmbedPath(raw);
			const ext = filePath.split('.').pop()?.toLowerCase() ?? '';
			const isImage = IMAGE_EXTS.includes(ext);
			const isVideo = VIDEO_EXTS.includes(ext);

			if (
				(isImage && this.plugin.settings.showImages) ||
				(isVideo && this.plugin.settings.showVideos)
			) {
				const fileLink = this.app.metadataCache.getFirstLinkpathDest(
					filePath,
					file.path
				);
				if (fileLink) {
					const resourcePath = this.app.vault.adapter.getResourcePath(
						fileLink.path
					);
					if (isImage) {
						const img = createEl('img');
						img.src = resourcePath;
						img.alt = file.basename;
						return img;
					}
					const video = createEl('video');
					video.src = resourcePath;
					video.muted = true;
					video.loop = true;
					video.autoplay = true;
					return video;
				}
			}
		}

		if (this.plugin.settings.showAudios) {
			const audioRegex = /!\[\[(.*?\.(?:mp3|wav|ogg|m4a|flac))\]\]/i;
			if (audioRegex.test(content)) {
				const audioIcon = createDiv({ cls: 'audio-thumbnail' });
				setIcon(audioIcon, 'music');
				audioIcon.createSpan({ text: ' Audio' });
				return audioIcon;
			}
		}

		return null;
	}
}

class NoteConfigModal extends Modal {
	private file: TFile;
	private imagePaths: string[] = [];
	private currentImageIndex = 0;
	private boardView: FileBoardsView;

	constructor(app: App, file: TFile, boardView: FileBoardsView) {
		super(app);
		this.file = file;
		this.boardView = boardView;
	}

	async onOpen(): Promise<void> {
		this.setTitle(`Note config: ${this.file.basename}`);
		await this.loadImages();
		this.displayContent();
	}

	private async loadImages(): Promise<void> {
		const content = await this.app.vault.cachedRead(this.file);
		const regex = new RegExp(IMAGE_LINK_REGEX.source, 'g');
		let match: RegExpExecArray | null;
		while ((match = regex.exec(content)) !== null) {
			const raw = match[1] || match[3];
			if (!raw) continue;
			const normalized = normalizeEmbedPath(raw);
			const ext = normalized.split('.').pop()?.toLowerCase() ?? '';
			if (IMAGE_EXTS.includes(ext)) {
				this.imagePaths.push(raw.trim());
			}
		}
	}

	private displayContent(): void {
		const { contentEl } = this;
		contentEl.empty();

		if (this.imagePaths.length > 0) {
			contentEl.createEl('h3', { text: 'Embedded images' });
			const rawPath = this.imagePaths[this.currentImageIndex];
			const normalized = normalizeEmbedPath(rawPath);
			const fileLink = this.app.metadataCache.getFirstLinkpathDest(
				normalized,
				this.file.path
			);

			if (fileLink) {
				const imgContainer = contentEl.createDiv({ cls: 'image-container' });
				const img = imgContainer.createEl('img');
				img.src = this.app.vault.adapter.getResourcePath(fileLink.path);
				img.alt = fileLink.basename;

				if (this.imagePaths.length > 1) {
					const buttonsContainer = contentEl.createDiv({
						cls: 'buttons-container',
					});
					const prevButton = buttonsContainer.createEl('button', {
						cls: 'nav-button',
						text: '‹',
					});
					prevButton.addEventListener('click', () => {
						this.currentImageIndex =
							(this.currentImageIndex - 1 + this.imagePaths.length) %
							this.imagePaths.length;
						this.displayContent();
					});
					const nextButton = buttonsContainer.createEl('button', {
						cls: 'nav-button',
						text: '›',
					});
					nextButton.addEventListener('click', () => {
						this.currentImageIndex =
							(this.currentImageIndex + 1) % this.imagePaths.length;
						this.displayContent();
					});
				}

				const setThumbnailButton = contentEl.createEl('button', {
					cls: 'set-button',
					text: 'Set as primary thumbnail',
				});
				setThumbnailButton.addEventListener('click', () => {
					void this.setThumbnail(rawPath);
				});
			}
		}

		contentEl.createEl('hr');
		contentEl.createEl('h3', { text: 'Custom thumbnail' });

		const currentCustom =
			this.boardView.plugin.settings.noteThumbnails[this.file.path];
		if (currentCustom) {
			contentEl.createEl('p', {
				cls: 'fb-custom-thumb-current',
				text: `Current: ${currentCustom}`,
			});
		}

		const inputContainer = contentEl.createDiv({ cls: 'fb-custom-thumb-row' });
		const textInput = new TextComponent(inputContainer);
		textInput.setPlaceholder('Image path (e.g. Attachments/img.png)');
		textInput.inputEl.addClass('fb-custom-thumb-input');

		new ButtonComponent(inputContainer)
			.setButtonText('Set')
			.setCta()
			.onClick(async () => {
				const val = textInput.getValue().trim();
				if (!val) return;
				this.boardView.plugin.settings.noteThumbnails[this.file.path] = val;
				await this.boardView.plugin.saveSettings();
				this.close();
			});

		if (currentCustom) {
			new ButtonComponent(contentEl)
				.setButtonText('Remove custom thumbnail')
				.setWarning()
				.onClick(async () => {
					delete this.boardView.plugin.settings.noteThumbnails[this.file.path];
					await this.boardView.plugin.saveSettings();
					this.displayContent();
				});
		}
	}

	private async setThumbnail(rawPath: string): Promise<void> {
		const escaped = escapeRegExp(rawPath);
		const removeRegex = new RegExp(
			`!\\[\\[${escaped}\\]\\]|!\\[[^\\]]*\\]\\(${escaped}\\)`,
			'g'
		);

		await this.app.vault.process(this.file, (content) => {
			const stripped = content.replace(removeRegex, '').replace(/^\s+/, '');
			const embed = rawPath.startsWith('file:///')
				? `![](${rawPath})`
				: `![[${rawPath}]]`;
			return `${embed}\n\n${stripped}`;
		});

		await this.boardView.renderView();
		this.close();
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
