import { App, Modal, Notice, PluginSettingTab, Setting } from 'obsidian';
import type FileBoardsPlugin from './main';

export type ThumbnailMode = 'cover' | 'background';

export interface FileBoardsSettings {
	openNoteInNewTab: boolean;
	columns: number;
	showFiles: boolean;
	showImages: boolean;
	showVideos: boolean;
	showAudios: boolean;
	thumbnailMode: ThumbnailMode;
	isCustomOrder: boolean;
	autoSortAlphabetical: boolean;
	autoSortByType: boolean;
	customOrders: Record<string, string[]>;
	pinnedFiles: string[];
	showDates: boolean;
	folderThumbnails: Record<string, string>;
	noteThumbnails: Record<string, string>;
}

export type BooleanFilterKey =
	| 'autoSortAlphabetical'
	| 'autoSortByType'
	| 'showImages'
	| 'showVideos'
	| 'showAudios';

export const DEFAULT_SETTINGS: FileBoardsSettings = {
	openNoteInNewTab: false,
	columns: 3,
	showFiles: true,
	showImages: true,
	showVideos: true,
	showAudios: true,
	thumbnailMode: 'cover',
	isCustomOrder: false,
	autoSortAlphabetical: true,
	autoSortByType: true,
	customOrders: {},
	pinnedFiles: [],
	showDates: false,
	folderThumbnails: {},
	noteThumbnails: {},
};

class ConfirmResetModal extends Modal {
	private onConfirm: () => Promise<void>;

	constructor(app: App, onConfirm: () => Promise<void>) {
		super(app);
		this.onConfirm = onConfirm;
	}

	onOpen(): void {
		this.setTitle('Reset all settings?');
		const { contentEl } = this;
		contentEl.createEl('p', {
			text: 'Custom orders, pinned files, and custom thumbnails will be restored to defaults.',
		});

		const buttons = contentEl.createDiv({ cls: 'modal-button-container' });
		const cancelBtn = buttons.createEl('button', { text: 'Cancel' });
		cancelBtn.addEventListener('click', () => this.close());

		const confirmBtn = buttons.createEl('button', {
			cls: 'mod-warning',
			text: 'Reset settings',
		});
		confirmBtn.addEventListener('click', () => {
			void this.onConfirm().then(() => this.close());
		});
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

export class FileBoardsSettingTab extends PluginSettingTab {
	plugin: FileBoardsPlugin;

	constructor(app: App, plugin: FileBoardsPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();

		new Setting(containerEl)
			.setName('Open note in new tab')
			.setDesc('Open notes in a new tab when clicked.')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.openNoteInNewTab)
					.onChange(async (value) => {
						this.plugin.settings.openNoteInNewTab = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName('Columns')
			.setDesc('Number of columns for the masonry layout.')
			.addSlider((slider) =>
				slider
					.setLimits(1, 6, 1)
					.setValue(this.plugin.settings.columns)
					.setDynamicTooltip()
					.onChange(async (value) => {
						this.plugin.settings.columns = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName('Thumbnail mode')
			.setDesc('How images are displayed inside note cards.')
			.addDropdown((dropdown) =>
				dropdown
					.addOption('cover', 'Header (cover)')
					.addOption('background', 'Full background (low opacity)')
					.setValue(this.plugin.settings.thumbnailMode)
					.onChange(async (value) => {
						this.plugin.settings.thumbnailMode = value as ThumbnailMode;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl).setName('Auto-sorting defaults').setHeading();

		new Setting(containerEl)
			.setName('Sort alphabetically')
			.setDesc('Sort items A-Z within each group.')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.autoSortAlphabetical)
					.onChange(async (value) => {
						this.plugin.settings.autoSortAlphabetical = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName('Group by file type')
			.setDesc('Groups by folders, notes, images, videos, audio, and other files.')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.autoSortByType)
					.onChange(async (value) => {
						this.plugin.settings.autoSortByType = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl).setName('Media visibility').setHeading();

		new Setting(containerEl)
			.setName('Show other files')
			.setDesc('Display non-Markdown files on the board.')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.showFiles)
					.onChange(async (value) => {
						this.plugin.settings.showFiles = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName('Show images')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.showImages)
					.onChange(async (value) => {
						this.plugin.settings.showImages = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName('Show videos')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.showVideos)
					.onChange(async (value) => {
						this.plugin.settings.showVideos = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName('Show audio')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.showAudios)
					.onChange(async (value) => {
						this.plugin.settings.showAudios = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl).setName('Card display').setHeading();

		new Setting(containerEl)
			.setName('Show dates')
			.setDesc('Show creation and modification dates on cards.')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.showDates)
					.onChange(async (value) => {
						this.plugin.settings.showDates = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName('Reset to defaults')
			.setDesc('Restore all settings to their default values.')
			.addButton((btn) =>
				btn
					.setButtonText('Reset all settings')
					.setWarning()
					.onClick(() => {
						new ConfirmResetModal(this.app, async () => {
							this.plugin.settings = {
								...DEFAULT_SETTINGS,
								customOrders: {},
								pinnedFiles: [],
								folderThumbnails: {},
								noteThumbnails: {},
							};
							await this.plugin.saveSettings();
							this.display();
							new Notice('Settings reset to defaults.');
						}).open();
					})
			);
	}
}
