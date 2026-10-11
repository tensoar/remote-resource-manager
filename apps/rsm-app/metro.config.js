const { getDefaultConfig } = require("expo/metro-config");
const { withUniwindConfig } = require("uniwind/metro");
const path = require("path");
const fs = require("fs");

const config = getDefaultConfig(__dirname);

config.resolver.resolveRequest = (context, moduleName, platform) => {
  if (
      platform === 'web' &&
      moduleName.includes('InputAccessoryView') &&
      !context.originModulePath.includes('safe-fallback')
  ) {
    // 强制导向 react-native-web 的普遍基础组件，并使用特定的绝对路径
    try {
      return context.resolveRequest(
          context,
          'react-native-web/dist/exports/View',
          platform
      );
    } catch (e) {
    }
  }

  if (moduleName.startsWith('.') && moduleName.endsWith('.js')) {
    const tsPath = moduleName.replace(/\.js$/, '.ts');
    const tsxPath = moduleName.replace(/\.js$/, '.tsx');
    const dir = path.dirname(context.originModulePath);

    const tsFullPath = path.resolve(dir, tsPath);
    const tsxFullPath = path.resolve(dir, tsxPath);

    if (fs.existsSync(tsFullPath)) {
      return context.resolveRequest(context, tsPath, platform);
    }
    if (fs.existsSync(tsxFullPath)) {
      return context.resolveRequest(context, tsxPath, platform);
    }
  }

  // 默认解析，确保不进入死循环
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = withUniwindConfig(config, {
  cssEntryFile: "./src/global.css",
});
