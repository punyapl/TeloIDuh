export type BuildMode = 'production' | 'development'
export interface BuildPaths {
    entry: string;
    build: string;
    html: string;
    favicon: string;
    src: string;
    locales: string;
    buildLocales: string;
}

export interface BuildEnv {
    emailJSPublicKey: string;
    emailJSVacancyTemplateId: string;
    emailJSRequestTemplateId: string;
    emailJSServiceId: string;
    ymapKey: string;
    token: string;
    mode: BuildMode;
    port: number;
    apiUrl: string;
    apiProxyTarget?: string;
    strapiURL: string;
}

export interface BuildOptions {
    mode: BuildMode;
    paths: BuildPaths;
    isDev: boolean;
    port: number;
    apiProxyTarget: string;
    apiUrl: string;
    strapiURL: string;
    ymapKey: string;
    emailJSPublicKey: string;
    emailJSVacancyTemplateId: string;
    emailJSRequestTemplateId: string;
    emailJSServiceId: string;
    project: 'storybook' | 'jest' | 'main';
}
