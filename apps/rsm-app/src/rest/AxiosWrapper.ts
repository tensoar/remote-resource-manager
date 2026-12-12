import axios, {AxiosInstance, AxiosRequestConfig, AxiosResponse, HttpStatusCode} from "axios";
import { MessageHub } from "@/util";
import {ApiInfo} from "@/rest/types";
import {R} from "@rsm/shared-all";

// type Body<T=any> = {
//     code: number,
//     msg: string,
//     data: T
// }

// type ResponseBody<T = any> = Body<T>;

const ApiSuccessCode = 1000;

// const needAuth = (config: AxiosRequestConfig): boolean => {
//     const url = config.url as string;
//     if (['/manager/login'].includes(url)) {
//         return false;
//     }
//     return !config.headers?.Authorization;
// }
//
// const requestInterceptor = async <T=any> (config: AxiosRequestConfig<T>): Promise<AxiosRequestConfig<T>> => {
//     if (!config.headers) {
//         config.headers = {};
//     }
//     config.validateStatus = (status: number) => true;
//
//     if (needAuth(config)) {
//         const auth = await StorageUtil.Auth.get();
//         config.headers.Authorization = auth.bearerToken;
//     }
//     return config;
// }

export class AxiosWrapper<T extends AxiosResponse<any>> {
    static createInstance(config: AxiosRequestConfig<any>, tokenProvider?: () => string | null) {
        const instance = axios.create(config);
        if (tokenProvider) {
            instance.interceptors.request.use((cfg) => {
                const token = tokenProvider();
                if (token) {
                    if (!cfg.headers) {
                        (cfg as any).headers = {};
                    }
                    (cfg.headers as any).Authorization = `Bearer ${token}`;
                }
                return cfg;
            });
        }
        return new CustomizedAxiosInstance(instance);
    }
}

class CustomizedAxiosInstance {
    constructor(private instance: AxiosInstance) {
    }

    private isHttpStatusCodeError(statusCode: number): boolean {
        return Math.floor(Math.floor(statusCode / 100)) !== 2 && statusCode !== HttpStatusCode.NotFound;
    }

    private extraStatusCode(resp: AxiosResponse<R<any>>): number {
        const respData = resp.data ;
        return resp.status ||  0;
    }

    private needLogout(statusCode: number): boolean {
        // 同时兼容 HTTP 状态码与业务返回码
        return statusCode === HttpStatusCode.Unauthorized || statusCode === HttpStatusCode.Forbidden
            || statusCode === 1401 || statusCode === 1403;
    }

    private extractBody<D = any>(resp: AxiosResponse<R<D>>): R<D> | R<null> {
        const respData = resp.data;
        const statusCode = this.extraStatusCode(resp);
        if (this.isHttpStatusCodeError(statusCode)) {
            let errText = `调用远程接口(${resp.config.url})错误`;
            if (resp.statusText) {
                errText = resp.statusText;
            }
            if (respData) {
                errText = respData.msg;
            }
            if (this.needLogout(statusCode)) {
                // 只发出登出动作，错误提示统一交给调用方，避免重复弹框
                MessageHub.emitAction('logout');
                return R.fail("登录已失效，请重新登录");
            }
            return R.fail(errText);
        }
        if (!respData) {
            return R.fail("远程调用失败,无有效返回,请检查网络连接");
        }
        if (respData.code !== ApiSuccessCode && this.needLogout(respData.code)) {
            MessageHub.emitAction('logout');
            return R.fail("登录已失效，请重新登录");
        }
        return new R(respData.code, respData.data, respData.msg);
    }

    async post<P, T>(url: string, data: P | null = null, config?: AxiosRequestConfig<P, T>): Promise<R<T | null>> {
        try {
            const resp = await this.instance.post<R<T>>(url, data, config);
            return this.extractBody<T>(resp);
        } catch(e) {
            console.log(e);
            // MessageHub.emitNotifier('error', "接口请求失败,请检查网络连接");
            return R.fail("接口请求失败,请检查网络连接");
        }
    }

    async put<P, T>(url: string, data: P | null = null, config?: AxiosRequestConfig<P, T>): Promise<R<T | null>> {
        try {
            const resp = await this.instance.put<R<T>>(url, data, config);
            return this.extractBody<T>(resp);
        } catch(e) {
            console.log(e);
            return R.fail("接口请求失败,请检查网络连接");
        }
    }

    async delete<P, T>(url: string, params: P | null = null, config?: AxiosRequestConfig<P, T>): Promise<R<T | null>> {
        try {
            let conf: AxiosRequestConfig = {}
            if (config) {
                conf = config;
            }
            if (params) {
                conf.params = params;
            }
            const resp = await this.instance.delete<R<T>>(url, conf);
            return this.extractBody<T>(resp);
        } catch(e) {
            console.log(e);
            return R.fail("接口请求失败,请检查网络连接");
        }
    }

    async get<P, T>(url: string, params: P | null = null, config?: AxiosRequestConfig<P, T>): Promise<R<T | null>> {
        try {
            let conf: AxiosRequestConfig = {}
            if (config) {
                conf = config;
            }
            if (params) {
                conf.params = params;
            }
            const resp = await this.instance.get<R<T>>(url, conf);
            return this.extractBody<T>(resp);
        } catch(e) {
            console.log(e);
            return R.fail("接口请求失败,请检查网络连接");
        }
    }

    async request<P, T>(apiInfo: ApiInfo, params: P | null = null, config?: AxiosRequestConfig<P, T>): Promise<R<T | null>> {
        switch (apiInfo.method) {
            case 'GET': return this.get(apiInfo.path, params, config);
            case 'POST': return this.post(apiInfo.path, params, config);
            case 'PUT': return this.put(apiInfo.path, params, config);
            case 'DELETE': return this.delete(apiInfo.path, params, config);
            default: return R.fail("不支持的请求类型");
        }
    }
}