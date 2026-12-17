import { App, PluginSettingTab, Setting } from 'obsidian';
import type FileBoardsPlugin from './main';

export interface CardBoardPluginSettings {
	openNoteInNewTab: boolean;
	cardWidth: number;
	cardHeight: number;
}

export const DEFAULT_SETTINGS: CardBoardPluginSettings = {
	openNoteInNewTab: false,
	cardWidth: 180,
	cardHeight: 165,
};

export class CardBoardSettingTab extends PluginSettingTab {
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
			.setDesc('Open clicked notes in a new tab instead of reusing the current tab.')
			.addToggle((toggle) =>
				toggle
					.setValue(this.plugin.settings.openNoteInNewTab)
					.onChange(async (value) => {
						this.plugin.settings.openNoteInNewTab = value;
						await this.plugin.saveSettings();
					})
			);

		new Setting(containerEl)
			.setName('Card width')
			.setDesc('Width of each board card in pixels (100–400).')
			.addText((text) =>
				text
					.setPlaceholder('180')
					.setValue(String(this.plugin.settings.cardWidth))
					.onChange(async (value) => {
						const parsed = parseInt(value, 10);
						if (!Number.isNaN(parsed) && parsed >= 100 && parsed <= 400) {
							this.plugin.settings.cardWidth = parsed;
							await this.plugin.saveSettings();
						}
					})
			);

		new Setting(containerEl)
			.setName('Card height')
			.setDesc('Height of each board card in pixels (100–400).')
			.addText((text) =>
				text
					.setPlaceholder('165')
					.setValue(String(this.plugin.settings.cardHeight))
					.onChange(async (value) => {
						const parsed = parseInt(value, 10);
						if (!Number.isNaN(parsed) && parsed >= 100 && parsed <= 400) {
							this.plugin.settings.cardHeight = parsed;
							await this.plugin.saveSettings();
						}
					})
			);
	}
}
