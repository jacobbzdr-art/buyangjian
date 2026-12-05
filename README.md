# buyangjian

更新网页代码或 `models/` 中的原始展示模型后，运行 `npm ci` 和 `npm run build`，将生成的 `web/` 文件与 `index.html` 一起提交。首页的静态成衣图在 `thumbs/pmk-long-print-front.webp`，更换默认款式或示例花稿时应同步更新。

首页的样式、首张预览图和模块地址由构建脚本写入。样式请改 `style.css`；预览图和模型应随款式更新。花稿识别代码在选择图片时加载。
