import {
	App,
	ItemView,
	Modal,
	Plugin,
	TFile,
	TFolder,
	WorkspaceLeaf,
	setIcon,
} from 'obsidian';
import {
	CardBoardPluginSettings,
	CardBoardSettingTab,
	DEFAULT_SETTINGS,
} from './settings';

export const VIEW_TYPE_FILE_BOARDS = 'file-boards-view';

const MEDIA_LINK_REGEX = /!\[\[(.*?)\]\]|!\[.*?\]\(([^)]*)\)/g;
const IMAGE_EXT_REGEX = /\.(jpg|jpeg|png|gif|bmp|webp|svg)$/i;
const VIDEO_EXT_REGEX = /\.(mp4|webm|ogv|mov)$/i;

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

export default class FileBoardsPlugin extends Plugin {
	settings: CardBoardPluginSettings;

	async onload(): Promise<void> {
		await this.loadSettings();
		this.addSettingTab(new CardBoardSettingTab(this.app, this));

		this.registerView(
			VIEW_TYPE_FILE_BOARDS,
			(leaf) => new FileBoardsView(leaf, this)
		);

		this.addRibbonIcon('layout-grid', 'Open file boards', () => {
			void this.activateView();
		});

		this.addCommand({
			id: 'open-board',
			name: 'Open board',
			callback: () => {
				void this.activateView();
			},
		});

		const refresh = (): void => this.refreshOpenViews();
		this.registerEvent(this.app.vault.on('create', refresh));
		this.registerEvent(this.app.vault.on('delete', refresh));
		this.registerEvent(this.app.vault.on('rename', refresh));
	}

	async activateView(): Promise<void> {
		const { workspace } = this.app;
		const existing = workspace.getLeavesOfType(VIEW_TYPE_FILE_BOARDS);
		let leaf: WorkspaceLeaf | null = existing[0] ?? null;

		if (!leaf) {
			leaf = workspace.getLeaf('tab');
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
		const data = (await this.loadData()) as Partial<CardBoardPluginSettings> | null;
		this.settings = Object.assign({}, DEFAULT_SETTINGS, data);
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
		this.refreshOpenViews();
	}
}

class FileBoardsView extends ItemView {
	private folderStack: TFolder[];
	private plugin: FileBoardsPlugin;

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

	async onOpen(): Promise<void> {
		await this.renderView();
	}

	async renderView(): Promise<void> {
		const container = this.contentEl;
		container.empty();
		container.addClass('fb-board-container');

		// Ensure current folder still exists after renames/deletes
		while (
			this.folderStack.length > 1 &&
			!this.app.vault.getAbstractFileByPath(
				this.folderStack[this.folderStack.length - 1].path
			)
		) {
			this.folderStack.pop();
		}

		const currentFolder = this.folderStack[this.folderStack.length - 1];
		await this.renderFolder(currentFolder, container);
	}

	private async renderFolder(folder: TFolder, parent: HTMLElement): Promise<void> {
		const header = parent.createDiv({ cls: 'fb-folder-header' });

		if (this.folderStack.length > 1) {
			const backBtn = header.createEl('button', {
				cls: 'fb-back-button',
				attr: { 'aria-label': 'Go back' },
			});
			setIcon(backBtn, 'arrow-left');
			backBtn.addEventListener('click', () => {
				this.folderStack.pop();
				void this.renderView();
			});
		}

		header.createSpan({
			cls: 'fb-folder-name',
			text: folder.isRoot() ? this.app.vault.getName() : folder.name,
		});

		const grid = parent.createDiv({ cls: 'fb-grid' });

		const folders = folder.children
			.filter((child): child is TFolder => child instanceof TFolder)
			.sort((a, b) => a.name.localeCompare(b.name));

		const notes = folder.children
			.filter((child): child is TFile => child instanceof TFile && child.extension === 'md')
			.sort((a, b) => a.basename.localeCompare(b.basename));

		if (folders.length === 0 && notes.length === 0) {
			parent.createDiv({
				cls: 'fb-empty',
				text: 'No folders or Markdown notes in this directory.',
			});
			return;
		}

		for (const subFolder of folders) {
			grid.appendChild(this.createFolderCard(subFolder));
		}

		for (const note of notes) {
			grid.appendChild(await this.createNoteCard(note));
		}
	}

	private createFolderCard(folder: TFolder): HTMLElement {
		const card = createDiv({ cls: ['fb-card', 'fb-folder-card'] });
		card.style.width = `${this.plugin.settings.cardWidth}px`;
		card.style.height = `${this.plugin.settings.cardHeight}px`;

		const iconEl = card.createDiv({ cls: 'fb-folder-icon' });
		setIcon(iconEl, 'folder');

		card.createDiv({ cls: 'fb-folder-title', text: folder.name });

		const count = folder.children.length;
		card.createDiv({
			cls: 'fb-folder-count',
			text: `${count} ${count === 1 ? 'item' : 'items'}`,
		});

		card.addEventListener('click', () => {
			this.folderStack.push(folder);
			void this.renderView();
		});

		return card;
	}

	private async createNoteCard(file: TFile): Promise<HTMLElement> {
		const card = createDiv({ cls: ['fb-card', 'fb-note-card'] });
		card.style.width = `${this.plugin.settings.cardWidth}px`;
		card.style.height = `${this.plugin.settings.cardHeight}px`;

		const content = await this.app.vault.cachedRead(file);
		const thumb = this.extractThumbnail(file, content);

		if (thumb) {
			card.addClass('fb-has-thumb');
			card.appendChild(thumb);
			card.createDiv({ cls: 'fb-card-overlay', text: file.basename });

			const configBtn = card.createEl('button', {
				cls: 'fb-config-button',
				attr: { 'aria-label': 'Choose thumbnail' },
			});
			setIcon(configBtn, 'image');
			configBtn.addEventListener('click', (e) => {
				e.stopPropagation();
				new NoteThumbnailModal(this.app, file, this).open();
			});
		} else {
			card.createDiv({ cls: 'fb-note-title', text: file.basename });
			const snippet = this.extractSnippet(content);
			if (snippet) {
				card.createDiv({ cls: 'fb-note-snippet', text: snippet });
			}
		}

		card.addEventListener('click', () => {
			void this.app.workspace.openLinkText(
				file.path,
				'',
				this.plugin.settings.openNoteInNewTab
			);
		});

		return card;
	}

	private extractSnippet(content: string): string {
		const withoutFrontmatter = content.replace(/^---[\s\S]*?---\s*/, '');
		const plain = withoutFrontmatter
			.replace(/!\[\[.*?\]\]|!\[.*?\]\(.*?\)/g, '')
			.replace(/[#*_`>~-]/g, ' ')
			.replace(/\s+/g, ' ')
			.trim();
		return plain.length > 130 ? `${plain.slice(0, 130)}…` : plain;
	}

	private extractThumbnail(file: TFile, content: string): HTMLElement | null {
		const regex = new RegExp(MEDIA_LINK_REGEX.source, 'g');
		let match: RegExpExecArray | null;

		while ((match = regex.exec(content)) !== null) {
			const raw = match[1] || match[2];
			if (!raw) continue;
			const filePath = normalizeEmbedPath(raw);

			if (!IMAGE_EXT_REGEX.test(filePath) && !VIDEO_EXT_REGEX.test(filePath)) {
				continue;
			}

			const linked = this.app.metadataCache.getFirstLinkpathDest(filePath, file.path);
			if (!linked) continue;

			const src = this.app.vault.adapter.getResourcePath(linked.path);
			if (IMAGE_EXT_REGEX.test(filePath)) {
				const img = createEl('img', { cls: 'fb-thumb-media' });
				img.src = src;
				img.alt = file.basename;
				return img;
			}

			const video = createEl('video', { cls: 'fb-thumb-media' });
			video.src = src;
			video.muted = true;
			video.preload = 'metadata';
			return video;
		}

		return null;
	}
}

class NoteThumbnailModal extends Modal {
	private file: TFile;
	private imagePaths: string[] = [];
	private currentIndex = 0;
	private boardView: FileBoardsView;

	constructor(app: App, file: TFile, boardView: FileBoardsView) {
		super(app);
		this.file = file;
		this.boardView = boardView;
	}

	async onOpen(): Promise<void> {
		this.setTitle(`Thumbnail — ${this.file.basename}`);
		await this.loadImages();
		this.renderModal();
	}

	private async loadImages(): Promise<void> {
		const content = await this.app.vault.cachedRead(this.file);
		const regex = new RegExp(MEDIA_LINK_REGEX.source, 'g');
		let match: RegExpExecArray | null;

		while ((match = regex.exec(content)) !== null) {
			const raw = match[1] || match[2];
			if (!raw) continue;
			const normalized = normalizeEmbedPath(raw);
			if (IMAGE_EXT_REGEX.test(normalized)) {
				this.imagePaths.push(raw.trim());
			}
		}
	}

	private renderModal(): void {
		const { contentEl } = this;
		contentEl.empty();

		if (this.imagePaths.length === 0) {
			contentEl.createEl('p', { text: 'No images found in this note.' });
			return;
		}

		const rawPath = this.imagePaths[this.currentIndex];
		const normalized = normalizeEmbedPath(rawPath);
		const linked = this.app.metadataCache.getFirstLinkpathDest(normalized, this.file.path);

		if (linked) {
			const imgContainer = contentEl.createDiv({ cls: 'fb-modal-image-wrap' });
			const img = imgContainer.createEl('img', { cls: 'fb-modal-image' });
			img.src = this.app.vault.adapter.getResourcePath(linked.path);
			img.alt = linked.basename;
		}

		const nav = contentEl.createDiv({ cls: 'fb-modal-nav' });

		if (this.imagePaths.length > 1) {
			const prevBtn = nav.createEl('button', { text: 'Previous' });
			prevBtn.addEventListener('click', () => {
				this.currentIndex =
					(this.currentIndex - 1 + this.imagePaths.length) % this.imagePaths.length;
				this.renderModal();
			});

			nav.createSpan({
				cls: 'fb-modal-counter',
				text: `${this.currentIndex + 1} / ${this.imagePaths.length}`,
			});

			const nextBtn = nav.createEl('button', { text: 'Next' });
			nextBtn.addEventListener('click', () => {
				this.currentIndex = (this.currentIndex + 1) % this.imagePaths.length;
				this.renderModal();
			});
		}

		const setBtn = contentEl.createEl('button', {
			cls: 'mod-cta fb-modal-set-btn',
			text: 'Set as thumbnail',
		});
		setBtn.addEventListener('click', () => {
			void this.setThumbnail(rawPath);
		});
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
