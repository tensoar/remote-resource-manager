const { getDefaultConfig } = require("expo/metro-config");
const { withUniwindConfig } = require("uniwind/metro");

const config = getDefaultConfig(__dirname);

config.resolver.resolveRequest = (context, moduleName, platform) => {
  // 1. 严格限制条件：只有 Web 平台，且明确包含目标组件
  // 2. 必须加上 !moduleName.includes('safe-fallback') 避免重定向后自身再次进入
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
      // 如果上述仍冲突，可以直接拦截并导向一个空文件
      // 例如：return { type: 'empty' }; 某些 Metro 版本支持直接返回 empty
    }
  }

  // 默认解析，确保不进入死循环
  return context.resolveRequest(context, moduleName, platform);
};

module.exports = withUniwindConfig(config, {
  cssEntryFile: "./src/global.css",
});
