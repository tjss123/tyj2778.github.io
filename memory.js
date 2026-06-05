/*
=== memory.js（第8段/共10段）===
=== 功能：IndexedDB初始化 + 话题存储 + 消息存储 ===
*/
var DB_NAME = 'AIWenYouDB';
var DB_VERSION = 1;
var db = null;

// 打开数据库
function openDB() {
  return new Promise(function(resolve, reject) {
    if (db) { resolve(db); return; }
    var request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = function(e) {
      var database = e.target.result;
      if (!database.objectStoreNames.contains('topics')) {
        var topicStore = database.createObjectStore('topics', { keyPath: 'id' });
        topicStore.createIndex('name', 'name', { unique: false });
        topicStore.createIndex('createdAt', 'createdAt', { unique: false });
      }
      if (!database.objectStoreNames.contains('messages')) {
        var msgStore = database.createObjectStore('messages', { keyPath: 'id', autoIncrement: true });
        msgStore.createIndex('topicId', 'topicId', { unique: false });
        msgStore.createIndex('role', 'role', { unique: false });
        msgStore.createIndex('time', 'time', { unique: false });
      }
      if (!database.objectStoreNames.contains('summaries')) {
        database.createObjectStore('summaries', { keyPath: 'topicId' });
      }
      if (!database.objectStoreNames.contains('settings')) {
        database.createObjectStore('settings', { keyPath: 'topicId' });
      }
      if (!database.objectStoreNames.contains('crossIndex')) {
        var crossStore = database.createObjectStore('crossIndex', { keyPath: 'id', autoIncrement: true });
        crossStore.createIndex('keyword', 'keyword', { unique: false });
        crossStore.createIndex('topicId', 'topicId', { unique: false });
      }
    };
    request.onsuccess = function(e) { db = e.target.result; resolve(db); };
    request.onerror = function(e) { reject(e); };
  });
}

// ==================== 话题存储 ====================
function saveTopicsToDB(topics) {
  return openDB().then(function(database) {
    var tx = database.transaction('topics', 'readwrite');
    var store = tx.objectStore('topics');
    store.clear();
    for (var i = 0; i < topics.length; i++) {
      store.put({
        id: topics[i].id,
        name: topics[i].name,
        createdAt: topics[i].createdAt,
        isDesignAssistant: topics[i].isDesignAssistant || false
      });
    }
    return new Promise(function(resolve) { tx.oncomplete = resolve; });
  });
}

function loadTopicsFromDB() {
  return openDB().then(function(database) {
    return new Promise(function(resolve) {
      var tx = database.transaction('topics', 'readonly');
      var store = tx.objectStore('topics');
      var request = store.getAll();
      request.onsuccess = function() { resolve(request.result || []); };
    });
  });
}

// ==================== 消息存储 ====================
function saveMessagesToDB(topicId, messages) {
  return openDB().then(function(database) {
    var tx = database.transaction('messages', 'readwrite');
    var store = tx.objectStore('messages');
    var index = store.index('topicId');
    var cursorRequest = index.openCursor(IDBKeyRange.only(topicId));
    cursorRequest.onsuccess = function(e) {
      var cursor = e.target.result;
      if (cursor) { store.delete(cursor.primaryKey); cursor.continue(); }
    };
    for (var i = 0; i < messages.length; i++) {
      store.put({
        topicId: topicId,
        role: messages[i].role,
        content: messages[i].content,
        mode: messages[i].mode || 'normal',
        time: messages[i].time || new Date().toISOString()
      });
    }
    return new Promise(function(resolve) { tx.oncomplete = resolve; });
  });
}

function loadMessagesFromDB(topicId) {
  return openDB().then(function(database) {
    return new Promise(function(resolve) {
      var tx = database.transaction('messages', 'readonly');
      var store = tx.objectStore('messages');
      var index = store.index('topicId');
      var request = index.getAll(IDBKeyRange.only(topicId));
      request.onsuccess = function() {
        var msgs = request.result || [];
        msgs.sort(function(a, b) { return new Date(a.time) - new Date(b.time); });
        resolve(msgs);
      };
    });
  });
}

// ==================== 设定存储 ====================
function saveSettingsToDB(topicId, settings) {
  return openDB().then(function(database) {
    var tx = database.transaction('settings', 'readwrite');
    var store = tx.objectStore('settings');
    store.put({ topicId: topicId, settings: settings });
    return new Promise(function(resolve) { tx.oncomplete = resolve; });
  });
}

function loadSettingsFromDB(topicId) {
  return openDB().then(function(database) {
    return new Promise(function(resolve) {
      var tx = database.transaction('settings', 'readonly');
      var store = tx.objectStore('settings');
      var request = store.get(topicId);
      request.onsuccess = function() { resolve(request.result ? request.result.settings : null); };
    });
  });
}

// ==================== 摘要存储 ====================
function saveSummaryToDB(topicId, summary) {
  return openDB().then(function(database) {
    var tx = database.transaction('summaries', 'readwrite');
    var store = tx.objectStore('summaries');
    store.put({ topicId: topicId, summary: summary, updatedAt: new Date().toISOString() });
    return new Promise(function(resolve) { tx.oncomplete = resolve; });
  });
}

function loadSummaryFromDB(topicId) {
  return openDB().then(function(database) {
    return new Promise(function(resolve) {
      var tx = database.transaction('summaries', 'readonly');
      var store = tx.objectStore('summaries');
      var request = store.get(topicId);
      request.onsuccess = function() { resolve(request.result ? request.result.summary : ''); };
    });
  });
}
/*
=== memory.js（第9段/共10段）===
=== 功能：跨话题索引 + 记忆压缩 + 完整导出导入 ===
*/

// ==================== 跨话题索引 ====================
function saveCrossIndex(keyword, topicId) {
  return openDB().then(function(database) {
    var tx = database.transaction('crossIndex', 'readwrite');
    var store = tx.objectStore('crossIndex');
    store.put({ keyword: keyword.toLowerCase(), topicId: topicId });
    return new Promise(function(resolve) { tx.oncomplete = resolve; });
  });
}

function searchCrossIndex(keyword) {
  return openDB().then(function(database) {
    return new Promise(function(resolve) {
      var tx = database.transaction('crossIndex', 'readonly');
      var store = tx.objectStore('crossIndex');
      var results = [];
      store.openCursor().onsuccess = function(e) {
        var cursor = e.target.result;
        if (cursor) {
          if (cursor.value.keyword.indexOf(keyword.toLowerCase()) !== -1) {
            results.push(cursor.value.topicId);
          }
          cursor.continue();
        } else { resolve(results); }
      };
    });
  });
}

// ==================== 记忆压缩 ====================
function compressMemory(topicId, messages) {
  if (messages.length <= MASTER_CONFIG.memory.keepRecentMessages) return Promise.resolve(messages);
  var recentMsgs = messages.slice(-MASTER_CONFIG.memory.keepRecentMessages);
  var oldMsgs = messages.slice(0, -MASTER_CONFIG.memory.keepRecentMessages);
  var summary = generateSummary(oldMsgs);
  return saveSummaryToDB(topicId, summary).then(function() {
    var summaryMsg = { role: 'system', content: '【早期对话摘要】' + summary, mode: 'system', time: new Date().toISOString() };
    return [summaryMsg].concat(recentMsgs);
  });
}

function generateSummary(messages) {
  if (messages.length === 0) return '';
  var userMsgs = messages.filter(function(m) { return m.role === 'user'; }).slice(-20);
  var aiMsgs = messages.filter(function(m) { return m.role === 'assistant'; }).slice(-20);
  var summaryParts = [];
  var topics = extractTopics(userMsgs);
  if (topics.length > 0) summaryParts.push('用户关注：' + topics.join('、'));
  var roles = extractRoles(aiMsgs);
  if (roles.length > 0) summaryParts.push('AI曾扮演：' + roles.join('、'));
  summaryParts.push('共' + messages.length + '条历史消息');
  return summaryParts.join('。') + '。';
}

function extractTopics(messages) {
  var keywords = ['世界观', '设定', '角色', '剧情', '规则', '属性', '技能', '道具', '战斗', '结局', '魂技', '武魂', '魂环'];
  var found = [];
  for (var i = 0; i < messages.length; i++) {
    for (var j = 0; j < keywords.length; j++) {
      if (messages[i].content.indexOf(keywords[j]) !== -1 && found.indexOf(keywords[j]) === -1) {
        found.push(keywords[j]);
      }
    }
  }
  return found.slice(0, 5);
}

function extractRoles(messages) {
  var found = [];
  for (var i = 0; i < messages.length; i++) {
    var content = messages[i].content;
    if (content.indexOf('你是') !== -1 || content.indexOf('扮演') !== -1) {
      var match = content.match(/你是(.{1,20})/);
      if (match && found.indexOf(match[1]) === -1) found.push(match[1]);
    }
  }
  return found.slice(0, 3);
}

// ==================== 完整导出导入 ====================
function exportAllToJSON() {
  return openDB().then(function(database) {
    var data = { version: '1.0', timestamp: new Date().toISOString(), topics: [], activeTopicId: GAME_STATE.activeTopicId };
    var promises = [];
    promises.push(loadTopicsFromDB().then(function(topics) {
      data.topics = topics;
      var innerPromises = [];
      for (var i = 0; i < topics.length; i++) {
        (function(topic) {
          innerPromises.push(
            Promise.all([
              loadMessagesFromDB(topic.id),
              loadSettingsFromDB(topic.id),
              loadSummaryFromDB(topic.id)
            ]).then(function(results) {
              topic.messages = results[0] || [];
              topic.settings = results[1] || MASTER_CONFIG.defaultTopic;
              topic.summary = results[2] || '';
            })
          );
        })(topics[i]);
      }
      return Promise.all(innerPromises);
    }));
    return Promise.all(promises).then(function() { return data; });
  });
}

function importAllFromJSON(data) {
  return openDB().then(function(database) {
    var promises = [];
    for (var i = 0; i < data.topics.length; i++) {
      var topic = data.topics[i];
      promises.push(
        Promise.all([
          saveMessagesToDB(topic.id, topic.messages || []),
          saveSettingsToDB(topic.id, topic.settings || MASTER_CONFIG.defaultTopic),
          saveSummaryToDB(topic.id, topic.summary || '')
        ])
      );
    }
    promises.push(saveTopicsToDB(data.topics));
    return Promise.all(promises);
  });
}
/*
=== memory.js（第10段/共10段）===
=== 功能：获取完整上下文 + 构建上下文消息 + 初始化 ===
*/

// ==================== 获取完整上下文 ====================
function getFullContext(topicId, currentMessage, mode) {
  return openDB().then(function(database) {
    return Promise.all([
      loadMessagesFromDB(topicId),
      loadSettingsFromDB(topicId),
      loadSummaryFromDB(topicId)
    ]).then(function(results) {
      var messages = results[0] || [];
      var settings = results[1] || MASTER_CONFIG.defaultTopic;
      var summary = results[2] || '';
      if (messages.length > MASTER_CONFIG.memory.keepRecentMessages + 10) {
        return compressMemory(topicId, messages).then(function(compressed) {
          return buildContextMessages(compressed, settings, summary, currentMessage, mode);
        });
      }
      return buildContextMessages(messages, settings, summary, currentMessage, mode);
    });
  });
}

function buildContextMessages(messages, settings, summary, currentMessage, mode) {
  var sysMsg = '';
  if (settings.personality) sysMsg += '【AI人设】' + settings.personality + '\n';
  if (settings.replyStyle) sysMsg += '【回复风格】' + settings.replyStyle + '\n';
  if (settings.behavior) sysMsg += '【行为约束】' + settings.behavior + '\n';
  if (settings.worldSetting) sysMsg += '【世界观】' + settings.worldSetting + '\n';
  if (settings.extraRules) sysMsg += '【额外规则】' + settings.extraRules + '\n';
  if (summary) sysMsg += '【历史摘要】' + summary + '\n';

  if (mode === 'story') {
    sysMsg += '\n【剧情模式】用以下格式回复：===剧情===(第三人称动作场景描写)===对话===(角色台词)\n';
  }

  sysMsg += '\n保持自然多变的对话风格。用户没有明确要求的情况下，不要主动添加特殊口头禅。';

  var result = [{ role: 'system', content: sysMsg }];
  for (var i = 0; i < messages.length; i++) {
    if (messages[i].role !== 'system') {
      result.push({ role: messages[i].role, content: messages[i].content });
    }
  }
  result.push({ role: 'user', content: currentMessage });
  return result;
}

// ==================== 初始化 ====================
openDB().then(function() {
  console.log('🧠 memory.js IndexedDB 已就绪');
}).catch(function(e) {
  console.warn('⚠️ IndexedDB初始化失败，回退到localStorage', e.message);
});

console.log('📦 memory.js 加载完毕');
