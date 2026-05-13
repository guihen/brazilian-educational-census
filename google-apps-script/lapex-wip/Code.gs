/**
 * LAPEX WIP — Google Apps Script Web App (same deployment model as script.google.com/.../exec).
 *
 * SETUP
 * 1. script.google.com → New project → paste these files (or use clasp push).
 * 2. Project Settings → Script properties:
 *      JIRA_EMAIL       = your @nubank.com.br Atlassian email
 *      JIRA_API_TOKEN   = https://id.atlassian.com/manage-profile/security/api-tokens
 *    Optional:
 *      JIRA_JQL         = custom JQL (default: LAPEX + statusCategory In Progress)
 *      JIRA_SITE        = https://nubank.atlassian.net (only if site changes)
 * 3. Deploy → New deployment → Select type: Web app
 *      Execute as: Me
 *      Who has access: Anyone within Nubank (or your org) / Anyone with the link — match your policy
 * 4. Open the /exec URL; share that link for presentations.
 *
 * Query params on the /exec URL:
 *   ?tasks=1       — only issuetype Task
 *   ?hideEpics=1  — hide Epics
 */

var DEFAULT_JIRA_SITE = 'https://nubank.atlassian.net';
var DEFAULT_JQL =
  'project = LAPEX AND statusCategory = "In Progress" ORDER BY updated DESC';
var BOARD_URL =
  'https://nubank.atlassian.net/jira/software/c/projects/LAPEX/boards/26425';

function getProp_(key, required) {
  var v = PropertiesService.getScriptProperties().getProperty(key);
  if (required && (!v || !String(v).trim())) {
    throw new Error('Missing Script Property: ' + key);
  }
  return v;
}

function escapeHtml_(s) {
  if (s == null) return '';
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function normalizeIssue_(issue) {
  var f = issue.fields || {};
  var assignee =
    f.assignee && f.assignee.displayName ? f.assignee.displayName : '—';
  return {
    key: issue.key,
    summary: f.summary || '',
    type: f.issuetype && f.issuetype.name ? f.issuetype.name : '',
    status: f.status && f.status.name ? f.status.name : '',
    assignee: assignee,
    priority: f.priority && f.priority.name ? f.priority.name : '—',
    updated: (f.updated || '').slice(0, 10),
  };
}

function fetchJiraIssues_() {
  var email = getProp_('JIRA_EMAIL', true);
  var token = getProp_('JIRA_API_TOKEN', true);
  var site = getProp_('JIRA_SITE', false) || DEFAULT_JIRA_SITE;
  var jql = getProp_('JIRA_JQL', false) || DEFAULT_JQL;
  var auth =
    'Basic ' + Utilities.base64Encode(email + ':' + token, Utilities.Charset.UTF_8);

  var all = [];
  var startAt = 0;
  var pageSize = 100;

  for (var guard = 0; guard < 50; guard++) {
    var url =
      site.replace(/\/$/, '') +
      '/rest/api/3/search?jql=' +
      encodeURIComponent(jql) +
      '&startAt=' +
      startAt +
      '&maxResults=' +
      pageSize +
      '&fields=key,summary,status,assignee,issuetype,priority,updated';

    var res = UrlFetchApp.fetch(url, {
      method: 'get',
      headers: { Authorization: auth, Accept: 'application/json' },
      muteHttpExceptions: true,
    });

    var code = res.getResponseCode();
    var body = res.getContentText();
    if (code !== 200) {
      throw new Error(
        'Jira HTTP ' + code + ': ' + escapeHtml_(body.slice(0, 800))
      );
    }

    var json = JSON.parse(body);
    var issues = json.issues || [];
    for (var i = 0; i < issues.length; i++) {
      all.push(normalizeIssue_(issues[i]));
    }

    if (issues.length === 0 || startAt + issues.length >= json.total) {
      break;
    }
    startAt += issues.length;
  }

  return all;
}

function applyFilters_(issues, tasksOnly, hideEpics) {
  var out = issues.slice();
  if (tasksOnly) {
    out = out.filter(function (r) {
      return r.type === 'Task';
    });
  }
  if (hideEpics) {
    out = out.filter(function (r) {
      return r.type !== 'Epic';
    });
  }
  return out;
}

function buildExecUrl_(e) {
  var base = ScriptApp.getService().getUrl();
  if (!base) {
    return '';
  }
  var params = [];
  if (e && e.parameter && e.parameter.tasks === '1') params.push('tasks=1');
  if (e && e.parameter && e.parameter.hideEpics === '1') {
    params.push('hideEpics=1');
  }
  if (!params.length) return base;
  return base + (base.indexOf('?') >= 0 ? '&' : '?') + params.join('&');
}

/**
 * Web app entrypoint — deployed URL ends in /exec
 */
function doGet(e) {
  var tasksOnly = e && e.parameter && e.parameter.tasks === '1';
  var hideEpics = e && e.parameter && e.parameter.hideEpics === '1';

  try {
    var raw = fetchJiraIssues_();
    var visible = applyFilters_(raw, tasksOnly, hideEpics);

    var t = HtmlService.createTemplateFromFile('Dashboard');
    t.issues = visible;
    t.totalRaw = raw.length;
    t.tasksOnly = tasksOnly;
    t.hideEpics = hideEpics;
    t.boardUrl = BOARD_URL;
    t.generatedAt = new Date().toISOString();
    t.execBase = ScriptApp.getService().getUrl() || '';

    return t
      .evaluate()
      .setTitle('LAPEX — Work in progress')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  } catch (err) {
    var msg = err && err.message ? err.message : String(err);
    return HtmlService.createHtmlOutput(
      '<pre style="font-family:system-ui,monospace;padding:1.2rem;white-space:pre-wrap">' +
        escapeHtml_(msg) +
        '</pre>'
    ).setTitle('LAPEX WIP — Error');
  }
}
