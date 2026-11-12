# FastViz 沙箱 HTML 验收

引用文件页面应显示并旋转立方体；滚出视口后暂停，等待 15 秒应显示静态快照。

```fastviz-html
src: visualizations/three-cube.html
network: cdn
title: Three.js 旋转立方体
```

下面的按钮验证 Node/Vault 隔离与 CSP 网络限制。

```fastviz-html
<!doctype html>
<html>
<head><meta charset="utf-8"><style>body{font:14px sans-serif;color:var(--fv-text);padding:12px}button{margin:4px}</style></head>
<body>
<button onclick="document.getElementById('require').textContent=String(typeof require)">测试 require</button>
<span id="require"></span>
<button onclick="try{parent.document;document.getElementById('parent').textContent='可访问外层'}catch(e){document.getElementById('parent').textContent='外层隔离OK'}">测试外层</button>
<span id="parent"></span>
<button onclick="fetch('https://example.com').then(()=>document.getElementById('network').textContent='联网').catch(()=>document.getElementById('network').textContent='网络被拒OK')">测试联网</button>
<span id="network"></span>
</body>
</html>
```

禁网模式用独立代码块验证：

```fastviz-html
src: visualizations/network-none.html
height: 180
network: none
title: 禁网 CSP 测试
```

