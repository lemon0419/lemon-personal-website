import { createWorkBuddyCloud } from '@tencent-ai/workbuddy-cloud-sdk';

/**
 * WorkBuddy 云服务公开配置（可安全下发到前端）。
 * 数字分身通过 keyless LLM 通道调用大模型，无需用户自备 API Key。
 * 注意：该通道绑定应用发布域名，只有在 WorkBuddy 发布的站点下才能正常调用。
 */
export const publicConfig = {
  resourceId: 'wbcs_bbQXerGr7PuppnZL14YY67',
  endpoint: 'https://qiaonan-site.app.workbuddy.host',
  oauthRelayBaseUrl: 'https://www.workbuddy.cn/v2/as/genie-baas/oauth',
  publishableKey: 'wbpk_cZhSJ9Rcfwi8UuBZtKGnfL_JaFL8mo3yMZ6woecbY0AR607HaekHzrW',
} as const;

export const cloud = createWorkBuddyCloud({
  endpoint: publicConfig.endpoint,
  oauthRelayBaseUrl: publicConfig.oauthRelayBaseUrl,
  publishableKey: publicConfig.publishableKey,
});
