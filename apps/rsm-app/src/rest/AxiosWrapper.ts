import axios, {AxiosInstance, AxiosRequestConfig, AxiosResponse, HttpStatusCode} from "axios";
import MessageHub from "@/util/MessageHub";
import {ApiInfo} from "@/rest/types";

type Body<T=any> = {
    code: number,
    msg: string,
    data: T
}

type ResponseBody<T = any> = Body<T>;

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

export default class AxiosWrapper<T extends AxiosResponse<any>> {
    static createInstance(config: AxiosRequestConfig<any>) {
        const instance = axios.create(config);
        // instance.interceptors.request.use(requestInterceptor);
        return new CustomizedAxiosInstance(instance);
    }
}

class CustomizedAxiosInstance {
    constructor(private instance: AxiosInstance) {
    }

    private isHttpStatusCodeError(statusCode: number): boolean {
        return Math.floor(Math.floor(statusCode / 100)) !== 2 && statusCode !== HttpStatusCode.NotFound;
    }

    private extraStatusCode(resp: AxiosResponse<ResponseBody>): number {
        const respData = resp.data ;
        return resp.status ||  0;
    }

    private needLogout(statusCode: number): boolean {
        return statusCode === HttpStatusCode.Unauthorized || statusCode === HttpStatusCode.Forbidden;
    }

    private extractData<R>(resp: AxiosResponse<ResponseBody<R>>): R | null {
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
            MessageHub.emitNotifier('error', errText);
            if (this.needLogout(statusCode)) {
                MessageHub.emitAction('logout');
                return null;
            }
            return null;
        }
        if (!respData) {
            MessageHub.emitNotifier('error', "远程调用失败,无有效返回,请检查网络连接");
            return null;
        }
        if (respData.code !== ApiSuccessCode) {
            MessageHub.emitNotifier('error', respData.msg);
            if (this.needLogout(respData.code)) {
                MessageHub.emitAction('logout');
            }
            return null;
        }
        return respData.data;
    }

    async post<T, R>(url: string, data: T | null = null, config?: AxiosRequestConfig<R, T>): Promise<R | null> {
        try {
            const resp = await this.instance.post<ResponseBody<R>>(url, data, config);
            return this.extractData<R>(resp);
        } catch(e) {
            console.log(e);
            MessageHub.emitNotifier('error', "接口请求失败,请检查网络连接");
            return null;
        }
    }

    async put<T, R>(url: string, data: T | null = null, config?: AxiosRequestConfig<R, T>): Promise<R | null> {
        try {
            const resp = await this.instance.put<ResponseBody<R>>(url, data, config);
            return this.extractData<R>(resp);
        } catch(e) {
            console.log(e);
            MessageHub.emitNotifier('error', "接口请求失败,请检查网络连接");
            return null;
        }
    }

    async delete<T, R>(url: string, params: T | null = null, config?: AxiosRequestConfig<R, T>): Promise<R | null> {
        try {
            let conf: AxiosRequestConfig = {}
            if (config) {
                conf = config;
            }
            if (params) {
                conf.params = params;
            }
            const resp = await this.instance.delete<ResponseBody<R>>(url, conf);
            return this.extractData<R>(resp);
        } catch(e) {
            console.log(e);
            MessageHub.emitNotifier('error', "接口请求失败,请检查网络连接");
            return null;
        }
    }

    async get<T, R>(url: string, params: T | null = null, config?: AxiosRequestConfig<R, T>): Promise<R | null> {
        try {
            let conf: AxiosRequestConfig = {}
            if (config) {
                conf = config;
            }
            if (params) {
                conf.params = params;
            }
            const resp = await this.instance.get<ResponseBody<R>>(url, conf);
            return this.extractData<R>(resp);
        } catch(e) {
            console.log(e);
            MessageHub.emitNotifier('error', "接口请求失败,请检查网络连接");
            return null;
        }
    }

    async request<T, R>(apiInfo: ApiInfo, params: T | null = null, config?: AxiosRequestConfig<R, T>): Promise<R | null> {
        switch (apiInfo.method) {
            case 'GET': return this.get(apiInfo.path, params, config);
            case 'POST': return this.post(apiInfo.path, params, config);
            case 'PUT': return this.put(apiInfo.path, params, config);
            case 'DELETE': return this.delete(apiInfo.path, params, config);
            default: return null;
        }
    }
}